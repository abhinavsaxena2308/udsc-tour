// Floating POI labels: one SDF glyph atlas, ONE draw call for every label, pill and leader.
//
//  - atlas: built at startup from the system UI font with a Euclidean distance transform
//    (Felzenszwalb & Huttenlocher), single-channel SDF, crisp at any size
//  - drawn as an overlay AFTER post-processing, so tone mapping / LUT never shift the colours
//  - occlusion: a label hides when buildings (scene.json footprints + heights) block the
//    line of sight to its anchor; checked a few times per second on the CPU
//  - collision: overlapping labels on screen keep the nearer / more important one
//  - tiering: major places fade out by ~520 m, minor ones by ~110 m (opacity ramp, no pop)
//  - leader line from each pill down to its anchor point
import * as THREE from 'three';
import { rasterizeAtlas, CELL, FONT_PX } from './sdf.js';

const MAJOR_KINDS = new Set(['building', 'college', 'park', 'university', 'pitch', 'school', 'hospital', 'place_of_worship']);
const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'ice_cream', 'bar', 'pub']);
const SKIP = new Set(['gate', 'bench', 'waste_basket', 'street_lamp', 'traffic_signals']);
// pill colours follow the UI tokens in index.html (--accent, ochre, --ink)
const STYLE = {
  major: { bg: 0x9b1c1c, size: 15, range: 520 },
  food: { bg: 0x8a5a12, size: 13, range: 110 },
  minor: { bg: 0x2a2420, size: 13, range: 110 },
};
const LEADER_PX = 34, PAD_X = 9, PILL_H = 25;

// ---------------------------------------------------------------- SDF atlas
// built off the main thread (web/workers/label.js); falls back to the main thread if
// workers or OffscreenCanvas are unavailable
async function buildAtlas(chars, font) {
  let res = null;
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const worker = new Worker(new URL('../workers/label.js', import.meta.url), { type: 'module' });
      res = await new Promise((resolve, reject) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = reject;
        worker.postMessage({ chars, font });
      });
      worker.terminate();
    }
  } catch { res = null; }
  if (!res) res = rasterizeAtlas(chars, font, (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }));
  const tex = new THREE.DataTexture(res.data, res.W, res.H, THREE.RGBAFormat);
  tex.flipY = false;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, glyphs: res.glyphs };
}

// ---------------------------------------------------------------- occlusion grid
function buildingGrid(buildings) {
  const CELLM = 40, key = (i, j) => i * 100003 + j, grid = new Map();
  for (const b of buildings) {
    const pts = b.pts.map((p) => [p[0], -p[1]]);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const poly = { pts, h: b.h, x0, x1, z0, z1 };
    for (let i = Math.floor(x0 / CELLM); i <= Math.floor(x1 / CELLM); i++)
      for (let j = Math.floor(z0 / CELLM); j <= Math.floor(z1 / CELLM); j++) {
        if (!grid.has(key(i, j))) grid.set(key(i, j), []);
        grid.get(key(i, j)).push(poly);
      }
  }
  const inside = (x, z, p) => {
    if (x < p.x0 || x > p.x1 || z < p.z0 || z > p.z1) return false;
    let r = false;
    for (let i = 0, j = p.pts.length - 1; i < p.pts.length; j = i++) {
      const [xi, zi] = p.pts[i], [xj, zj] = p.pts[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r;
    }
    return r;
  };
  return {
    at(x, z) { for (const p of grid.get(key(Math.floor(x / CELLM), Math.floor(z / CELLM))) || []) if (inside(x, z, p)) return p; return null; },
  };
}

/**
 * @param {object} p
 * @param {object} p.scene   scene.json
 * @param {THREE.Camera} p.camera
 * @param {THREE.WebGLRenderer} p.renderer
 */
export async function createLabels({ scene: S, camera, renderer }) {
  const font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  const occ = buildingGrid(S.buildings);
  const items = [];
  for (const p of S.pois) {
    if (SKIP.has(p.kind) || !p.name || p.name.length > 46) continue;
    const kind = MAJOR_KINDS.has(p.kind) ? 'major' : FOOD.has(p.kind) ? 'food' : 'minor';
    // anchor on the roof for buildings, at head height for everything else
    const y = p.h ? p.h + 0.5 : kind === 'major' ? 4 : 1.6;
    const own = occ.at(p.x, -p.y);
    items.push({ name: p.name, kind, pos: new THREE.Vector3(p.x, y, -p.y), own, alpha: 0, target: 0, visible: false });
  }
  const chars = [...new Set(items.map((i) => i.name).join(''))].filter((c) => c !== ' ').sort();
  const { tex, glyphs } = await buildAtlas(chars, font);

  // instance layout per label: [leader, pill, glyph, glyph, ...]
  const inst = [];
  items.forEach((it, li) => {
    const st = STYLE[it.kind];
    const scale = st.size / FONT_PX;
    let w = 0;
    for (const ch of it.name) w += (glyphs[ch]?.adv ?? FONT_PX * 0.3) * scale;
    const pw = Math.ceil(w + PAD_X * 2), ph = PILL_H + (st.size - 13);
    it.w = pw; it.h = ph; it.first = inst.length;
    const bottom = LEADER_PX;
    const col = new THREE.Color(st.bg);
    inst.push({ li, off: [-1, 0, 1, bottom], uv: [-2, 0, 0, 0], col });                      // leader
    inst.push({ li, off: [-pw / 2, bottom, pw / 2, bottom + ph], uv: [-1, ph / 2, pw, ph], col }); // pill
    let x = -pw / 2 + PAD_X;
    const cellPx = CELL * scale;
    for (const ch of it.name) {
      const gl = glyphs[ch];
      if (!gl) { x += FONT_PX * 0.3 * scale; continue; }
      const gx = x - gl.ox * scale;
      const gy = bottom + (ph - cellPx) / 2;
      inst.push({ li, off: [gx, gy, gx + cellPx, gy + cellPx], uv: [gl.u0, gl.v1, gl.u1, gl.v0], col: null });
      x += gl.adv * scale;
    }
    it.count = inst.length - it.first;
  });

  const quad = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  const n = inst.length;
  const aAnchor = new Float32Array(n * 3), aOff = new Float32Array(n * 4), aUv = new Float32Array(n * 4), aCol = new Float32Array(n * 3), aAlpha = new Float32Array(n);
  inst.forEach((q, i) => {
    const it = items[q.li];
    aAnchor.set([it.pos.x, it.pos.y, it.pos.z], i * 3);
    aOff.set(q.off, i * 4); aUv.set(q.uv, i * 4);
    const c = q.col || new THREE.Color(1, 1, 1);
    aCol.set([c.r, c.g, c.b], i * 3);
  });
  geo.setAttribute('aAnchor', new THREE.InstancedBufferAttribute(aAnchor, 3));
  geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(aOff, 4));
  geo.setAttribute('aUv', new THREE.InstancedBufferAttribute(aUv, 4));
  geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(aCol, 3));
  const alphaAttr = new THREE.InstancedBufferAttribute(aAlpha, 1);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.instanceCount = n;

  const material = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uAtlas: { value: tex }, uRes: { value: new THREE.Vector2(1, 1) } },
    vertexShader: /* glsl */`
      attribute vec3 aAnchor; attribute vec4 aOff; attribute vec4 aUv; attribute vec3 aCol; attribute float aAlpha;
      uniform vec2 uRes;
      varying vec2 vUv; varying vec2 vLocal; varying vec4 vKind; varying vec3 vCol; varying float vAlpha;
      void main() {
        vec4 clip = projectionMatrix * viewMatrix * vec4(aAnchor, 1.0);
        vec2 px = mix(aOff.xy, aOff.zw, position.xy);
        vUv = mix(aUv.xy, aUv.zw, position.xy);
        vLocal = px - aOff.xy;
        vKind = aUv; vCol = aCol; vAlpha = aAlpha;
        if (clip.w <= 0.0 || aAlpha <= 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 ndc = clip.xy / clip.w + px * 2.0 / uRes;
        gl_Position = vec4(ndc, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uAtlas;
      varying vec2 vUv; varying vec2 vLocal; varying vec4 vKind; varying vec3 vCol; varying float vAlpha;
      void main() {
        float a;
        vec3 col;
        if (vKind.x < -1.5) { a = 0.9; col = vCol; }                                   // leader
        else if (vKind.x < -0.5) {                                                    // pill: rounded-rect SDF
          vec2 hs = vec2(vKind.z, vKind.w) * 0.5;   // ("half" is reserved in GLSL ES 3.0)
          vec2 q = abs(vLocal - hs) - (hs - vec2(vKind.y));
          float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vKind.y;
          a = 0.94 * clamp(0.5 - d, 0.0, 1.0);
          col = vCol;
        } else {                                                                      // glyph
          float s = texture2D(uAtlas, vUv).r;
          float w = max(fwidth(s), 1e-3) * 0.75;
          a = smoothstep(0.5 - w, 0.5 + w, s);
          col = vec3(1.0);
        }
        gl_FragColor = vec4(col, a * vAlpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  const overlay = new THREE.Scene();
  overlay.add(mesh);

  // ---------------------------------------------------------------- per-frame logic
  const v = new THREE.Vector3(), camPos = new THREE.Vector3();
  let decideT = 0, enabled = true;
  const size = new THREE.Vector2();

  function occluded(it) {
    const steps = 14;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const x = camPos.x + (it.pos.x - camPos.x) * t, y = camPos.y + (it.pos.y - camPos.y) * t, z = camPos.z + (it.pos.z - camPos.z) * t;
      const b = occ.at(x, z);
      if (b && b !== it.own && y < b.h - 0.3) return true;
    }
    return false;
  }

  function decide() {
    camera.getWorldPosition(camPos);
    renderer.getDrawingBufferSize(size);
    const W = size.x / renderer.getPixelRatio(), H = size.y / renderer.getPixelRatio();
    const cand = [];
    for (const it of items) {
      const d = camPos.distanceTo(it.pos);
      const range = STYLE[it.kind].range;
      it.target = 0;
      if (d > range) continue;
      v.copy(it.pos).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) continue;
      if (occluded(it)) continue;
      const sx = (v.x * 0.5 + 0.5) * W, sy = (1 - (v.y * 0.5 + 0.5)) * H - LEADER_PX - it.h;
      const ramp = 1 - THREE.MathUtils.smoothstep(d, range * 0.72, range);    // fade with distance
      cand.push({ it, d, ramp, rect: [sx - it.w / 2, sy, sx + it.w / 2, sy + it.h], pri: (it.kind === 'major' ? 0 : 1e4) + d });
    }
    // greedy screen-space collision: important / near labels claim space first
    cand.sort((a, b) => a.pri - b.pri);
    const kept = [];
    for (const c of cand) {
      const [x0, y0, x1, y1] = c.rect;
      if (kept.some(([a0, b0, a1, b1]) => x0 < a1 + 4 && x1 > a0 - 4 && y0 < b1 + 3 && y1 > b0 - 3)) continue;
      kept.push(c.rect);
      c.it.target = c.ramp;
    }
  }

  function update(dt) {
    if (!enabled) return;
    if ((decideT -= dt) <= 0) { decideT = 0.2; decide(); }
    let dirty = false;
    const k = Math.min(1, dt * 8);
    for (const it of items) {
      const a = it.alpha + (it.target - it.alpha) * k;
      if (Math.abs(a - it.alpha) < 1e-3 && !(it.target === 0 && it.alpha > 0 && a < 0.01)) continue;
      it.alpha = a < 0.01 && it.target === 0 ? 0 : a;
      for (let i = it.first; i < it.first + it.count; i++) aAlpha[i] = it.alpha;
      dirty = true;
    }
    if (dirty) alphaAttr.needsUpdate = true;
  }

  /** Draw on top of whatever is on screen (call after post-processing). */
  function render() {
    if (!enabled) return;
    renderer.getDrawingBufferSize(size);
    material.uniforms.uRes.value.set(size.x / renderer.getPixelRatio(), size.y / renderer.getPixelRatio());
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(overlay, camera);
    renderer.autoClear = ac;
  }

  return {
    update, render, mesh, items,
    get visibleCount() { return items.filter((i) => i.alpha > 0.05).length; },
    setEnabled(on) { enabled = on; },
  };
}
