// Footsteps: triggered from the walk / run animation phase, sample chosen by the surface
// under the player (from scene.json roads and areas).
const SOFT_AREAS = new Set(['park', 'grass', 'pitch', 'playground']);
const PAVED = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway']);

function pip(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}

/** (x, z) -> { kind: 'asphalt' | 'paving' | 'grass' | 'dirt', sample, rate, level } */
export function createSurfaceSampler(S) {
  const CELL = 30, key = (i, j) => i * 100003 + j;
  const grid = new Map();
  for (const r of S.roads) {
    for (let k = 0; k < r.pts.length - 1; k++) {
      const a = r.pts[k], b = r.pts[k + 1], pad = r.w / 2 + 2;
      for (let i = Math.floor((Math.min(a[0], b[0]) - pad) / CELL); i <= Math.floor((Math.max(a[0], b[0]) + pad) / CELL); i++)
        for (let j = Math.floor((Math.min(a[1], b[1]) - pad) / CELL); j <= Math.floor((Math.max(a[1], b[1]) + pad) / CELL); j++) {
          if (!grid.has(key(i, j))) grid.set(key(i, j), []);
          grid.get(key(i, j)).push([a, b, r.w, r.kind]);
        }
    }
  }
  const soft = S.areas.filter((a) => SOFT_AREAS.has(a.kind));
  return (x, z) => {
    const y = -z;
    for (const [a, b, w, kind] of grid.get(key(Math.floor(x / CELL), Math.floor(y / CELL))) || []) {
      if (segDist(x, y, a, b) <= w / 2 + 0.6) {
        return PAVED.has(kind)
          ? { kind: 'paving', sample: 'hard', rate: 1.05, level: 0.9 }
          : { kind: 'asphalt', sample: 'hard', rate: 0.88, level: 0.75 };
      }
    }
    if (soft.some((a) => pip(x, y, a.pts))) return { kind: 'grass', sample: 'grass', rate: 1, level: 1 };
    return { kind: 'dirt', sample: 'grass', rate: 0.8, level: 0.8 };   // the dusty campus ground
  };
}

export function createFootsteps(ctx, out, buffers) {
  let lastPhase = 0, lastIdx = -1;
  const play = (surface, loud) => {
    const list = buffers[surface.sample];
    if (!list?.length) return;
    let i = Math.floor(Math.random() * list.length);
    if (i === lastIdx) i = (i + 1) % list.length;
    lastIdx = i;
    const s = ctx.createBufferSource();
    s.buffer = list[i];
    s.playbackRate.value = surface.rate * (0.92 + Math.random() * 0.16);
    const g = ctx.createGain();
    g.gain.value = surface.level * loud;
    s.connect(g).connect(out);
    s.start();
    s.onended = () => g.disconnect();
  };
  return {
    /**
     * @param {number} phase  0..1 position in the dominant walk/run cycle (two steps per cycle)
     * @param {number} speed  m/s
     * @param {boolean} grounded
     */
    update(phase, speed, grounded, surface) {
      // a step lands at phase 0 and 0.5 of the cycle
      const wrapped = phase < lastPhase;
      const atHalf = wrapped ? (lastPhase < 0.5 || phase >= 0.5) : (lastPhase < 0.5 && phase >= 0.5);
      if (grounded && speed > 0.4 && (wrapped || atHalf)) play(surface, speed > 4 ? 1.0 : 0.6);
      lastPhase = phase;
    },
    land(surface) { play(surface, 1.1); },
  };
}
