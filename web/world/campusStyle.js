// The South Campus look (docs/survey/BUILDINGS.md): Satish Grover's 1984-85 buildings are
// exposed grey concrete frames filled with rough random-rubble walls of Delhi quartzite (grey,
// with rust-brown stones), punched windows under concrete sunshades, flat roofs with concrete
// parapets. The Blender build gave every generic campus building red brick, which the campus
// does not have. This swaps that facade at runtime: no rebuild of campus.glb.
//
// The facade tile follows build_map.py's layout so the window glow (gbuffer.js WINDOW_RECT
// "standard") still lands on the glass: one tile = one bay x one storey, image rows top-down
// (glTF v), window at (62, 56)-(194, 172) of 256, slab band in the bottom 16 rows.
import * as THREE from 'three';

const T = 256;              // layout units of one tile (the canvas is drawn at 2x)
const MORTAR = '#b9b2a6';
const STONES = ['#8e8a83', '#9b968e', '#a8a39a', '#7f7b74', '#918b80', '#a09a8f', '#86817a', '#8d7a68', '#7d6a58', '#9a8a76'];
const CONCRETE = '#b6b1a8';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** Random-rubble masonry over a rectangle (layout units). */
function rubble(g, x0, y0, x1, y1, R) {
  g.fillStyle = MORTAR;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  for (let y = y0; y < y1;) {
    const rh = 13 + R() * 10;
    for (let x = x0 - R() * 20; x < x1;) {
      const w = 15 + R() * 22;
      const j = () => (R() - 0.5) * 5;
      const pts = [[x + 1.5 + j(), y + 1.5 + j()], [x + w - 1.5 + j(), y + 1.5 + j()], [x + w - 1.5 + j(), y + rh - 1.5 + j()], [x + 1.5 + j(), y + rh - 1.5 + j()]];
      // a fifth corner now and then: rubble, not ashlar
      if (R() < 0.45) pts.splice(1 + Math.floor(R() * 3), 0, [x + w * (0.3 + R() * 0.4), y + (R() < 0.5 ? 0.5 : rh - 0.5)]);
      g.beginPath();
      pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      g.closePath();
      const c = STONES[Math.floor(R() * STONES.length)];
      g.fillStyle = c; g.fill();
      // relief: a darker lower lip, a lighter upper one
      g.strokeStyle = 'rgba(40,36,32,0.28)'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(pts[pts.length - 1][0], pts[pts.length - 1][1]); g.lineTo(pts[pts.length - 2][0], pts[pts.length - 2][1]); g.stroke();
      g.strokeStyle = 'rgba(255,250,240,0.18)';
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]); g.stroke();
      x += w;
    }
    y += rh;
  }
}

/** Board-formed concrete: flat grey with faint horizontal shutter lines. */
function concrete(g, x, y, w, h, R) {
  g.fillStyle = CONCRETE; g.fillRect(x, y, w, h);
  g.strokeStyle = 'rgba(70,66,60,0.12)'; g.lineWidth = 0.8;
  for (let yy = y + 3 + R() * 3; yy < y + h; yy += 5 + R() * 3) { g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke(); }
  // weathering streaks
  for (let i = 0; i < w / 10; i++) { g.fillStyle = `rgba(60,56,50,${0.04 + R() * 0.05})`; g.fillRect(x + R() * w, y, 1 + R() * 2, h * (0.4 + R() * 0.6)); }
}

function canvasTexture(draw, renderer, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.scale(size / T, size / T);
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = false;                       // glTF UV convention, like the KTX2 facades it replaces
  t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** One storey-bay of a South Campus facade. */
export function facadeTexture(renderer, seed = 7) {
  return canvasTexture((g) => {
    const R = rng(seed);
    rubble(g, 0, 0, T, T, R);
    // exposed concrete frame: piers at the bay edges, slab band at the foot of the storey
    concrete(g, 0, 0, 13, T, R);
    concrete(g, T - 13, 0, 13, T, R);
    concrete(g, 0, T - 16, T, 16, R);
    // window: dark glass, steel frame, three panes and a transom, a light grille
    const [x0, y0, x1, y1] = [62, 56, 194, 172];
    const glass = g.createLinearGradient(0, y0, 0, y1);
    glass.addColorStop(0, '#2d3940'); glass.addColorStop(0.55, '#3a4a52'); glass.addColorStop(1, '#232c31');
    g.fillStyle = glass; g.fillRect(x0, y0, x1 - x0, y1 - y0);
    g.strokeStyle = '#d4d1ca'; g.lineWidth = 3;
    g.strokeRect(x0 + 1.5, y0 + 1.5, x1 - x0 - 3, y1 - y0 - 3);
    g.lineWidth = 2.2;
    for (const t of [1 / 3, 2 / 3]) { const x = x0 + (x1 - x0) * t; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); }
    g.beginPath(); g.moveTo(x0, y0 + 34); g.lineTo(x1, y0 + 34); g.stroke();
    g.strokeStyle = 'rgba(30,32,34,0.55)'; g.lineWidth = 1;
    for (let x = x0 + 9; x < x1; x += 9) { g.beginPath(); g.moveTo(x, y0 + 36); g.lineTo(x, y1); g.stroke(); }
    // sunshade (chhajja) over the window and its shadow, a sill below
    concrete(g, 44, 40, 168, 16, R);
    g.fillStyle = 'rgba(20,20,22,0.45)'; g.fillRect(x0, y0, x1 - x0, 8);
    concrete(g, 54, 172, 148, 9, R);
  }, renderer);
}

/** Plain rubble masonry (monument sign, boundary pieces). */
export function stoneTexture(renderer, seed = 11) {
  return canvasTexture((g) => rubble(g, 0, 0, T, T, rng(seed)), renderer);
}

const CONCRETE_LIN = new THREE.Color(CONCRETE).convertSRGBToLinear();

/**
 * Re-skin the generic campus buildings of campus.glb (mesh "buildings_brick" and its
 * parapets / roofs) in the South Campus stone-and-concrete style.
 * @returns {number} meshes changed
 */
export function restyleCampus(mapScene, renderer) {
  let n = 0;
  const facade = facadeTexture(renderer);
  mapScene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name === 'buildings_brick') {
      const m = o.material;
      if (m.map) facade.repeat.copy(m.map.repeat), facade.offset.copy(m.map.offset);
      m.map = facade;
      m.color.set(0xffffff);
      m.roughness = 0.92;
      m.needsUpdate = true;
      n++;
    } else if (o.name === 'parapets_campus' || o.name === 'roofs_campus') {
      o.material.color.copy(CONCRETE_LIN).multiplyScalar(o.name === 'roofs_campus' ? 0.85 : 1);
      n++;
    }
  });
  return n;
}
