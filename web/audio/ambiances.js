// Zone ambiences: synthesised beds crossfaded by where the player stands.
//
// Zones come from scene.json, never from hard-coded coordinates:
//   road      distance to trunk / primary / secondary / tertiary roads
//   lawn      inside the campus boundary or a park / grass area, away from traffic
//   canteen   near food POIs (restaurant, cafe, fast_food, ...)
//   market    many food / shop POIs close together (Satya Niketan)
//   library   near a POI or building whose name contains "library"
//   sports    on or beside a pitch
//   metro     near the metro station / railway POIs
import { noiseSource, filter, gain, chain, lfo, tone, burst, rand } from './synth.js';

const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'ice_cream', 'bar', 'pub', 'food_court']);
const MAJOR_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'trunk_link', 'primary_link']);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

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

/** Returns (x, z) -> { road, lawn, canteen, market, library, sports, metro } in 0..1. */
export function createZoneSampler(S) {
  const CELL = 60;
  const key = (i, j) => i * 100003 + j;
  const roadGrid = new Map();
  for (const r of S.roads) {
    if (!MAJOR_ROADS.has(r.kind)) continue;
    for (let k = 0; k < r.pts.length - 1; k++) {
      const a = r.pts[k], b = r.pts[k + 1];
      const i0 = Math.floor((Math.min(a[0], b[0]) - 60) / CELL), i1 = Math.floor((Math.max(a[0], b[0]) + 60) / CELL);
      const j0 = Math.floor((Math.min(a[1], b[1]) - 60) / CELL), j1 = Math.floor((Math.max(a[1], b[1]) + 60) / CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        if (!roadGrid.has(key(i, j))) roadGrid.set(key(i, j), []);
        roadGrid.get(key(i, j)).push([a, b, r.w]);
      }
    }
  }
  const food = S.pois.filter((p) => FOOD.has(p.kind));
  const shops = S.pois.filter((p) => FOOD.has(p.kind) || /shop|store|print|salon|saloon|optical|gym/i.test(p.kind + ' ' + p.name));
  const libraries = S.pois.filter((p) => /library/i.test(p.name));
  const metro = S.pois.filter((p) => /metro|station|railway|subway/i.test(p.kind + ' ' + p.name) || p.kind === 'transportation');
  const greens = S.areas.filter((a) => a.kind === 'park' || a.kind === 'grass');
  const pitches = S.areas.filter((a) => a.kind === 'pitch');
  const nearest = (list, x, y) => list.reduce((m, p) => Math.min(m, Math.hypot(p.x - x, p.y - y)), Infinity);

  return (x, z) => {
    const y = -z;   // scene.json is north-up
    let dRoad = Infinity;
    for (const [a, b, w] of roadGrid.get(key(Math.floor(x / CELL), Math.floor(y / CELL))) || []) {
      dRoad = Math.min(dRoad, segDist(x, y, a, b) - w / 2);
    }
    const road = 1 - smooth(4, 70, dRoad);
    const inGreen = greens.some((a) => pip(x, y, a.pts));
    const inCampus = pip(x, y, S.campus);
    const lawn = (inGreen ? 1 : inCampus ? 0.75 : 0.35) * (1 - 0.7 * road);
    const canteen = 1 - smooth(6, 45, nearest(food, x, y));
    let nShops = 0;
    for (const p of shops) if (Math.hypot(p.x - x, p.y - y) < 70) nShops++;
    const market = smooth(4, 14, nShops);
    const library = 1 - smooth(10, 45, nearest(libraries, x, y));
    let dPitch = Infinity;
    for (const a of pitches) {
      if (pip(x, y, a.pts)) { dPitch = 0; break; }
      for (let i = 0; i < a.pts.length; i++) dPitch = Math.min(dPitch, segDist(x, y, a.pts[i], a.pts[(i + 1) % a.pts.length]));
    }
    const sports = 1 - smooth(5, 50, dPitch);
    const metroW = 1 - smooth(20, 120, nearest(metro, x, y));
    return { road, lawn, canteen, market, library, sports, metro: metroW };
  };
}

/**
 * Builds every bed once; setWeights() crossfades them (~1.5 s), update() schedules the
 * one-shot details (birds, horns, clinks, page flips, whistles, chimes) for audible zones.
 */
export function createAmbiences(ctx, out, noise, { lite = false } = {}) {
  const zones = {};
  const bus = (name, level) => { const g = gain(ctx, 0); g.connect(out); zones[name] = { g, level, w: 0 }; return g; };

  // always-on wind, very low
  const wind = filter(ctx, 'lowpass', 450, 0.4);
  chain(noiseSource(ctx, noise, 0.6), wind, gain(ctx, 0.05), out);
  lfo(ctx, wind.frequency, 0.07, 180);

  // road: low rumble + passing-vehicle whooshes
  const road = bus('road', 0.55);
  chain(noiseSource(ctx, noise, 0.5), filter(ctx, 'lowpass', 260, 0.5), gain(ctx, 0.8), road);
  const passG = gain(ctx, 0.25);
  chain(noiseSource(ctx, noise, 1), filter(ctx, 'bandpass', 800, 0.6), passG, road);
  lfo(ctx, passG.gain, 0.13, 0.2);

  // canteen + market: crowd murmur from syllable-rate modulated speech bands
  const crowd = (name, level, bands) => {
    const g = bus(name, level);
    for (const f of bands) {
      const v = gain(ctx, 0.12);
      chain(noiseSource(ctx, noise, rand(0.9, 1.1)), filter(ctx, 'bandpass', f, 4), v, g);
      lfo(ctx, v.gain, rand(2.5, 5.5), 0.1);
    }
    return g;
  };
  crowd('canteen', 0.9, lite ? [420, 900] : [330, 520, 780, 1150, 1600]);
  crowd('market', 0.8, lite ? [500, 1000] : [380, 640, 950, 1400]);

  // lawn: just the birds (scheduled) over the wind
  bus('lawn', 0.9);
  // library: a whisper of room tone
  const lib = bus('library', 0.5);
  chain(noiseSource(ctx, noise, 0.3), filter(ctx, 'lowpass', 180, 0.4), gain(ctx, 0.05), lib);
  // sports: a far-off crowd that swells
  const sp = bus('sports', 0.6);
  const swell = gain(ctx, 0.12);
  chain(noiseSource(ctx, noise, 0.8), filter(ctx, 'bandpass', 650, 1.2), swell, sp);
  lfo(ctx, swell.gain, 0.09, 0.1);
  // metro: rumble that rises when a train "arrives" (scheduled)
  const metro = bus('metro', 0.7);
  const rumbleG = gain(ctx, 0.0001);
  chain(noiseSource(ctx, noise, 0.4), filter(ctx, 'lowpass', 120, 0.7), rumbleG, metro);

  const next = { bird: 0, horn: 0, clink: 0, page: 0, whistle: 0, train: rand(8, 20), chime: 0, call: 0 };
  let clock = 0;

  function setWeights(w) {
    const now = ctx.currentTime;
    for (const k in zones) {
      const z = zones[k];
      z.w = w[k] || 0;
      z.g.gain.setTargetAtTime(z.w * z.level, now, 0.5);   // 0.5 s time constant: ~1.5 s to settle
    }
  }

  function update(dt) {
    clock += dt;
    const t = ctx.currentTime + 0.05;
    const W = (k) => zones[k].w;
    if (W('lawn') > 0.08 && clock > next.bird) {
      // a short phrase of 2-5 chirps
      const base = rand(2400, 4200), n = Math.floor(rand(2, 6));
      for (let i = 0; i < n; i++) tone(ctx, zones.lawn.g, { freq: base * rand(0.9, 1.15), glideTo: base * rand(1.2, 1.6), t: t + i * rand(0.09, 0.16), peak: 0.05, attack: 0.01, release: 0.07 });
      next.bird = clock + rand(1.5, 6) / Math.max(0.3, W('lawn'));
    }
    if ((W('road') > 0.15 || W('market') > 0.3) && clock > next.horn) {
      // auto / car horns: two detuned squares, sometimes a double beep
      const f = rand(360, 560), far = rand(0.3, 1);
      for (let k = 0; k < (Math.random() < 0.4 ? 2 : 1); k++) {
        tone(ctx, zones.road.g, { type: 'square', freq: f, t: t + k * 0.22, peak: 0.035 * far, attack: 0.01, hold: rand(0.08, 0.2), release: 0.06 });
        tone(ctx, zones.road.g, { type: 'square', freq: f * 1.26, t: t + k * 0.22, peak: 0.025 * far, attack: 0.01, hold: rand(0.08, 0.2), release: 0.06 });
      }
      next.horn = clock + rand(2, 9) / Math.max(0.25, Math.max(W('road'), W('market')));
    }
    if ((W('canteen') > 0.2 || W('market') > 0.3) && clock > next.clink) {
      tone(ctx, zones.canteen.g, { freq: rand(2600, 4200), t, peak: 0.03, attack: 0.002, release: rand(0.15, 0.35) });
      next.clink = clock + rand(0.6, 3);
    }
    if (W('library') > 0.3 && clock > next.page) {
      burst(ctx, zones.library.g, noise, { t, freq: 2600, q: 0.8, peak: 0.06, attack: 0.04, hold: 0.05, release: 0.18, sweepTo: 4200 });
      next.page = clock + rand(4, 12);
    }
    if (W('sports') > 0.3 && clock > next.whistle) {
      const o = tone(ctx, zones.sports.g, { freq: 2900, t, peak: 0.04, attack: 0.02, hold: rand(0.15, 0.5), release: 0.08 });
      lfo(ctx, o.frequency, 28, 70).stop(t + 1);
      next.whistle = clock + rand(6, 18);
    }
    if (W('metro') > 0.1 && clock > next.train) {
      // a train passes: rumble swells and fades over ~12 s, with the platform chime
      rumbleG.gain.cancelScheduledValues(t);
      rumbleG.gain.setTargetAtTime(0.6, t, 2.5);
      rumbleG.gain.setTargetAtTime(0.0001, t + 7, 2.5);
      [659, 523, 392].forEach((f, i) => tone(ctx, zones.metro.g, { freq: f, t: t + 1 + i * 0.45, peak: 0.04, attack: 0.01, release: 0.6 }));
      next.train = clock + rand(35, 70);
    }
  }

  return { setWeights, update, zones };
}
