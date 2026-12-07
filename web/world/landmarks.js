// What the 2026-12-07 survey found (docs/survey/REPORT.md): Google Street View at the
// Benito Juarez Marg gate (Oct 2025) and at the metro end on Mahatma Gandhi Rd (May 2022), one
// photo sphere inside campus, and the place names Google Maps shows inside the outline.
// Street View does not drive inside the campus, so in-campus items are names only.
//
// Everything here is placed by lat / lon and built from code at startup (one group, shared
// materials): gates with black steel leaves between white pillars, the blue Delhi University
// pylon sign, a guard booth, the police-booth board, and at the metro end a bus shelter, a
// food cart with umbrella and tarp, two metal booths, twin dustbins and a hand pump.
// Signs are drawn on canvases; the DU emblem is not reproduced (a plain ring stands in).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { stoneTextures } from './campusStyle.js';

// ---------------------------------------------------------------- survey data
export const SURVEY = {
  // OSM names -> what the campus calls them (Google Maps / Street View signage)
  rename: {
    'Library Building': 'South Campus Library',
    'Health centre': 'WUS Health Centre',
    'Managment Block': 'Management Block',
    'Geetanjali hostel': "Geetanjali Hostel (Women's)",
  },
  // names Google Maps shows with no OSM label; `building: true` also names the footprint under it
  pois: [
    { name: 'University of Delhi South Campus', kind: 'university', lat: 28.584593, lon: 77.163605 },
    { name: 'Duwa Building', kind: 'building', lat: 28.586903, lon: 77.163817 },
    { name: 'Animal House', kind: 'building', lat: 28.586506, lon: 77.162238, building: true },
    { name: 'Department of Biochemistry', kind: 'building', lat: 28.583990, lon: 77.162264, building: true },
    { name: 'Department of Financial Studies', kind: 'office', lat: 28.585521, lon: 77.164098 },
    { name: 'Basketball Court', kind: 'pitch', lat: 28.586110, lon: 77.164677 },
    { name: 'EV charging', kind: 'charging_station', lat: 28.583939, lon: 77.163400 },
    { name: 'Police Booth, PS South Campus', kind: 'police', lat: 28.583235, lon: 77.164170 },
  ],
  // OSM gate nodes; the main gate's sign and booth as seen on Street View
  gates: [
    { lat: 28.583355, lon: 77.164258, sign: true, booth: true },   // S Campus Rd x Benito Juarez Marg
    { lat: 28.583178, lon: 77.164439 },
    { lat: 28.590387, lon: 77.168292, sign: true, booth: true },   // metro end
    { lat: 28.590170, lon: 77.168423 },
  ],
  // web photos (docs/survey/BUILDINGS.md): the stone "University of Delhi South Campus" sign by
  // the Google Maps campus pin, and the boards over two building entrances
  monuments: [{ type: 'duStone', lat: 28.584593, lon: 77.163605 }],
  buildingSigns: [
    { building: "Geetanjali Hostel (Women's)", text: 'GEETANJALI HOSTEL', style: 'redBand' },
    { building: 'Department of Biochemistry', text: 'BIMAL K. BACHHAWAT BLOCK', style: 'whiteBand' },
  ],
  props: [
    { type: 'policeBoard', lat: 28.583235, lon: 77.164170 },
    { type: 'busShelter', lat: 28.590333, lon: 77.168443 },
    { type: 'foodCart', lat: 28.590452, lon: 77.168389 },
    { type: 'kiosk', lat: 28.590505, lon: 77.168420, tint: 'grey' },
    { type: 'kiosk', lat: 28.590520, lon: 77.168455, tint: 'red' },
    { type: 'dustbins', lat: 28.590510, lon: 77.168500 },
    { type: 'handPump', lat: 28.590515, lon: 77.168530 },
  ],
};

// ---------------------------------------------------------------- helpers
function pip(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const centroid = (pts) => pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
function toXY(S, lat, lon) {
  const MY = 111320, MX = MY * Math.cos(S.origin.lat * Math.PI / 180);
  return [(lon - S.origin.lon) * MX, (lat - S.origin.lat) * MY];
}
/** Nearest road segment: unit direction (scene x / y), width, distance. */
function nearestRoad(S, x, y, kinds = null) {
  let best = { d: Infinity, u: [1, 0], w: 5, kind: null };
  for (const r of S.roads) {
    if (kinds && !kinds.has(r.kind)) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      if (!l2) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d < best.d) { const l = Math.sqrt(l2); best = { d, u: [dx / l, dy / l], w: r.w || 5, kind: r.kind }; }
    }
  }
  return best;
}
const DRIVE = new Set(['primary', 'secondary', 'tertiary', 'residential', 'service', 'unclassified', 'trunk']);

/** Rename OSM places and add the surveyed names. Call before labels and the places menu. */
export function applySurveyNames(S) {
  const inArea = (x, y) => !S.zone || pip(x, y, S.zone);
  for (const p of S.pois) if (SURVEY.rename[p.name]) p.name = SURVEY.rename[p.name];
  for (const b of S.buildings) if (SURVEY.rename[b.name]) b.name = SURVEY.rename[b.name];
  for (const s of SURVEY.pois) {
    const [x, y] = toXY(S, s.lat, s.lon);
    if (!inArea(x, y) || S.pois.some((p) => p.name === s.name)) continue;
    const poi = { name: s.name, kind: s.kind, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    if (s.building) {
      const b = S.buildings.find((bd) => pip(x, y, bd.pts));
      if (b) { b.name = s.name; const c = centroid(b.pts); poi.x = c[0]; poi.y = c[1]; poi.h = b.h; }
    }
    S.pois.push(poi);
  }
}

// ---------------------------------------------------------------- materials + canvases
function mats(patch) {
  const m = (color, rough = 0.85, extra = {}) => {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra });
    patch?.(mat);
    return mat;
  };
  return {
    plaster: m(0xe8e3d8, 0.9), plasterDark: m(0xb9b2a3, 0.9), steel: m(0x1b1d20, 0.45, { metalness: 0.6 }),
    blue: m(0x1d4b9c, 0.55), grey: m(0x8b8e8c, 0.6, { metalness: 0.35 }), rust: m(0x8a3d2c, 0.75),
    glass: m(0x2c3a42, 0.2), roof: m(0xc9c6bd, 0.7), red: m(0xb2302a, 0.7), green: m(0x2f7d4f, 0.7),
    tarp: m(0x2f86c9, 0.8, { side: THREE.DoubleSide }), wood: m(0x6e4b2e, 0.9), concrete: m(0xa9a397, 0.95),
    pump: m(0x23262a, 0.5, { metalness: 0.5 }),
  };
}
const DEVA = '"Nirmala UI", "Noto Sans Devanagari", "Mangal", "Kohinoor Devanagari", sans-serif';
const LATIN = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
function canvasTex(w, h, draw, renderer) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  return t;
}
function fitText(g, text, font, size, maxW) {
  let s = size;
  do { g.font = font.replace('{s}', s); s -= 2; } while (g.measureText(text).width > maxW && s > 10);
}
function signMat(tex, patch) {
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
  patch?.(mat);
  return mat;
}

// ---------------------------------------------------------------- builders (local frame:
// x across, y up, z = the side the thing faces; placed later with one rotation)
const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);

function duPylon(M, renderer, patch) {
  const g = new THREE.Group();
  const w = 1.5, hL = 4.3, hR = 3.85, d = 0.28, lift = 0.5;
  const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(w, 0), new THREE.Vector2(w, hR), new THREE.Vector2(0, hL)]);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }).translate(-w / 2, lift, -d / 2), M.blue);
  const tex = canvasTex(600, 1720, (c, W, H) => {
    c.fillStyle = '#1d4b9c'; c.fillRect(0, 0, W, H);
    // white inset border, following the slanted top
    c.strokeStyle = '#f4f6fb'; c.lineWidth = 12;
    const sy = H / hL, inset = 34;
    c.beginPath(); c.moveTo(inset, H - inset); c.lineTo(W - inset, H - inset);
    c.lineTo(W - inset, H - hR * sy + inset + 10); c.lineTo(inset, inset + 6); c.closePath(); c.stroke();
    // a plain ring where the real sign carries the university emblem
    c.lineWidth = 9; c.beginPath(); c.arc(W / 2, 330, 62, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#f4f6fb'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const line = (t, y, font, size) => { fitText(c, t, font, size, W - 2 * inset - 30); c.fillText(t, W / 2, y); };
    line('दिल्ली', 560, `700 {s}px ${DEVA}`, 120);
    line('विश्वविद्यालय', 700, `700 {s}px ${DEVA}`, 120);
    line('साउथ कैम्पस', 850, `700 {s}px ${DEVA}`, 104);
    c.fillRect(110, 950, W - 220, 5);
    line('Delhi', 1060, `700 {s}px ${LATIN}`, 96);
    line('University', 1180, `700 {s}px ${LATIN}`, 96);
    line('South Campus', 1320, `600 {s}px ${LATIN}`, 80);
  }, renderer);
  // ShapeGeometry UVs are the shape's own metres: scale the texture onto [0, w] x [0, hL]
  tex.repeat.set(1 / w, 1 / hL);
  const face = signMat(tex, patch);
  const front = new THREE.Mesh(new THREE.ShapeGeometry(shape).translate(-w / 2, lift, d / 2 + 0.004), face);
  const back = front.clone(); back.rotation.y = Math.PI;
  const base = new THREE.Mesh(box(1.9, lift, 0.6), M.plaster);
  g.add(body, front, back, base);
  return g;
}

function gateLeaf(width, M) {
  const parts = [box(width, 0.07, 0.06, width / 2, 0.12), box(width, 0.07, 0.06, width / 2, 1.95), box(width, 0.05, 0.05, width / 2, 1.05)];
  for (let x = 0.06; x < width; x += 0.13) parts.push(box(0.028, 1.95, 0.028, x, 0.1));
  parts.push(box(0.06, 2.12, 0.06, 0.03, 0), box(0.06, 2.12, 0.06, width - 0.03, 0));
  return new THREE.Mesh(mergeGeometries(parts), M.steel);
}

function gate(width, M) {
  // local x across the road, z points out of the campus
  const g = new THREE.Group();
  const half = width / 2 + 0.45;
  for (const s of [-1, 1]) {
    g.add(new THREE.Mesh(mergeGeometries([box(0.72, 2.85, 0.72, s * half, 0), box(0.9, 0.16, 0.9, s * half, 2.85), box(0.5, 0.18, 0.5, s * half, 3.01)]), M.plaster));
    // leaves swung open, inward, against the pillars
    const leaf = gateLeaf(width / 2, M);
    leaf.position.set(s * (half - 0.36), 0, -0.36);
    leaf.rotation.y = s > 0 ? -Math.PI / 2 + 0.12 : Math.PI / 2 - 0.12;
    if (s < 0) leaf.scale.x = 1;
    g.add(leaf);
  }
  return g;
}

function guardBooth(M) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries([box(1.7, 0.95, 1.7), box(0.22, 1.25, 1.7, -0.74, 0.95), box(0.22, 1.25, 1.7, 0.74, 0.95), box(1.7, 1.25, 0.22, 0, 0.95, -0.74)]), M.plaster));
  g.add(new THREE.Mesh(box(1.3, 1.05, 0.04, 0, 1.05, 0.8), M.glass));
  g.add(new THREE.Mesh(box(1.3, 1.05, 0.04, 0, 1.05, -0.62), M.glass));
  g.add(new THREE.Mesh(box(2.1, 0.14, 2.1, 0, 2.2), M.plasterDark));
  return g;
}

function policeBoard(M, renderer, patch) {
  const g = new THREE.Group();
  const tex = canvasTex(1400, 380, (c, W, H) => {
    c.fillStyle = '#fbfaf6'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#b3241f'; c.lineWidth = 16; c.strokeRect(14, 14, W - 28, H - 28);
    c.fillStyle = '#b3241f'; c.textAlign = 'center'; c.textBaseline = 'middle';
    fitText(c, 'POLICE BOOTH, PS SOUTH CAMPUS', `800 {s}px ${LATIN}`, 92, W - 120); c.fillText('POLICE BOOTH, PS SOUTH CAMPUS', W / 2, 128);
    fitText(c, 'SOUTH WEST DISTRICT NEW DELHI', `800 {s}px ${LATIN}`, 92, W - 120); c.fillText('SOUTH WEST DISTRICT NEW DELHI', W / 2, 262);
  }, renderer);
  const face = signMat(tex, patch);
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(3.3, 0.9).translate(0, 2.05, 0.03), face));
  g.add(new THREE.Mesh(mergeGeometries([box(3.4, 1.0, 0.05, 0, 1.6), box(0.08, 2.5, 0.08, -1.4, 0, -0.04), box(0.08, 2.5, 0.08, 1.4, 0, -0.04)]), M.grey));
  return g;
}

function busShelter(M, renderer, patch) {
  const g = new THREE.Group();
  const posts = [];
  for (const x of [-2.3, 2.3]) for (const z of [-0.7, 0.55]) posts.push(box(0.09, 2.55, 0.09, x, 0, z));
  g.add(new THREE.Mesh(mergeGeometries(posts), M.grey));
  const roof = new THREE.Mesh(box(5.2, 0.12, 2.0, 0, 2.55, -0.05), M.roof);
  roof.rotation.x = -0.05;
  g.add(roof);
  g.add(new THREE.Mesh(box(4.6, 1.6, 0.04, 0, 0.75, -0.72), M.glass));
  g.add(new THREE.Mesh(mergeGeometries([box(3.6, 0.06, 0.42, 0, 0.45, -0.45), box(0.06, 0.45, 0.06, -1.6, 0, -0.45), box(0.06, 0.45, 0.06, 1.6, 0, -0.45)]), M.steel));
  // DTC-style stop board on the roof edge
  const tex = canvasTex(1024, 160, (c, W, H) => {
    c.fillStyle = '#c8282b'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffffff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    fitText(c, 'बस स्टॉप  ·  BUS STOP', `700 {s}px ${DEVA}`, 84, W - 60); c.fillText('बस स्टॉप  ·  BUS STOP', W / 2, H / 2 + 4);
  }, renderer);
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(4.0, 0.62).translate(0, 2.98, 0.96), signMat(tex, patch)));
  g.add(new THREE.Mesh(box(4.0, 0.62, 0.05, 0, 2.67, 0.92), M.grey));
  return g;
}

function foodCart(M, renderer, patch) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries([box(1.7, 0.08, 0.95, 0, 0.82), box(1.6, 0.6, 0.85, 0, 0.22)]), M.grey));
  const wheels = [];
  for (const s of [-1, 1]) wheels.push(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 16).rotateX(Math.PI / 2).translate(s * 0.55, 0.24, 0.47));
  g.add(new THREE.Mesh(mergeGeometries(wheels), M.steel));
  // big pots on the counter
  const pots = [];
  for (const x of [-0.5, 0, 0.5]) pots.push(new THREE.CylinderGeometry(0.2, 0.17, 0.26, 14).translate(x, 1.03, 0));
  g.add(new THREE.Mesh(mergeGeometries(pots), M.grey));
  // striped umbrella (vertex colours per gore) on a pole
  const umb = new THREE.ConeGeometry(1.35, 0.5, 12, 1, true).toNonIndexed();
  const cols = [0xd63a2f, 0xf2c230, 0x2b7bd0, 0x2f9e57];
  const col = [], pos = umb.attributes.position;
  for (let i = 0; i < pos.count; i++) { const c = new THREE.Color(cols[Math.floor(i / 6) % 4]); col.push(c.r, c.g, c.b); }
  umb.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const umbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  patch?.(umbMat);
  g.add(new THREE.Mesh(umb.translate(0, 2.35, 0), umbMat));
  g.add(new THREE.Mesh(box(0.04, 2.1, 0.04, 0, 0.1), M.steel));
  // blue tarp on two poles behind
  const tarp = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.8), M.tarp);
  tarp.rotation.x = -Math.PI / 2 + 0.12; tarp.position.set(-0.6, 2.75, -1.2);
  g.add(tarp);
  g.add(new THREE.Mesh(mergeGeometries([box(0.05, 2.75, 0.05, -2.6, 0, -2.5), box(0.05, 2.75, 0.05, 1.4, 0, -2.5)]), M.wood));
  // menu board
  const tex = canvasTex(720, 460, (c, W, H) => {
    c.fillStyle = '#a61f1d'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffe9a8'; c.textBaseline = 'middle';
    const rows = [['छोले कुलचे', '40'], ['राजमा चावल', '40'], ['छोले भटूरे', '40'], ['कढ़ी चावल', '40']];
    rows.forEach(([a, b], i) => { c.font = `700 62px ${DEVA}`; c.textAlign = 'left'; c.fillText(a, 34, 70 + i * 106); c.textAlign = 'right'; c.fillText('₹' + b, W - 34, 70 + i * 106); });
  }, renderer);
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.77).translate(0, 0.5, 0.49), signMat(tex, patch)));
  return g;
}

function kiosk(M, tint) {
  const g = new THREE.Group();
  const mat = tint === 'red' ? M.rust : M.grey;
  g.add(new THREE.Mesh(mergeGeometries([box(1.5, 0.85, 1.3), box(0.12, 1.2, 1.3, -0.69, 0.85), box(0.12, 1.2, 1.3, 0.69, 0.85), box(1.5, 1.2, 0.12, 0, 0.85, -0.59), box(1.5, 0.25, 1.3, 0, 2.05)]), mat));
  g.add(new THREE.Mesh(box(1.26, 1.0, 0.02, 0, 0.95, 0.6), M.glass));   // service window at the front
  g.add(new THREE.Mesh(box(1.9, 0.08, 1.7, 0, 2.3, 0.1), M.grey));
  g.add(new THREE.Mesh(box(1.7, 0.3, 1.5, 0, -0.3), M.concrete));
  return g;
}

function dustbins(M) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.21, 0.62, 14).translate(-0.3, 0.55, 0), M.blue));
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.21, 0.62, 14).translate(0.3, 0.55, 0), M.green));
  g.add(new THREE.Mesh(mergeGeometries([box(0.05, 0.9, 0.05, -0.62, 0), box(0.05, 0.9, 0.05, 0.62, 0), box(1.3, 0.04, 0.04, 0, 0.8)]), M.steel));
  return g;
}

function handPump(M) {
  const geo = mergeGeometries([
    new THREE.CylinderGeometry(0.09, 0.12, 0.95, 12).translate(0, 0.47, 0),
    new THREE.CylinderGeometry(0.035, 0.035, 0.4, 8).rotateX(Math.PI / 2).translate(0, 0.72, 0.22),
    box(0.04, 0.04, 0.9, 0, 0.98, -0.3),
    new THREE.CylinderGeometry(0.42, 0.45, 0.08, 16).translate(0, 0.04, 0.15),
  ]);
  return new THREE.Mesh(geo, M.pump);
}

function duStone(M, renderer, patch) {
  // grey rubble wall on a low plinth, a cream stone plaque with the name, a planter in front
  const g = new THREE.Group();
  const st = stoneTextures(renderer);
  st.map.repeat.set(2.2, 1.2); st.normalMap.repeat.set(2.2, 1.2);
  const stone = new THREE.MeshStandardMaterial({ map: st.map, normalMap: st.normalMap, roughness: 0.95 });
  patch?.(stone);
  g.add(new THREE.Mesh(box(4.6, 0.35, 1.3, 0, 0), M.concrete));
  g.add(new THREE.Mesh(box(4.0, 2.2, 0.7, 0, 0.35), stone));
  g.add(new THREE.Mesh(box(4.15, 0.12, 0.8, 0, 2.55), M.concrete));
  const tex = canvasTex(1100, 460, (c, W, H) => {
    c.fillStyle = '#e9e1cc'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#b9ae94'; c.lineWidth = 10; c.strokeRect(10, 10, W - 20, H - 20);
    c.strokeStyle = '#5b5446'; c.lineWidth = 6; c.beginPath(); c.arc(W / 2, 96, 44, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#4a4438'; c.textAlign = 'center'; c.textBaseline = 'middle';
    fitText(c, 'UNIVERSITY OF DELHI', `700 {s}px Georgia, "Times New Roman", serif`, 92, W - 120); c.fillText('UNIVERSITY OF DELHI', W / 2, 240);
    fitText(c, 'SOUTH CAMPUS', `700 {s}px Georgia, "Times New Roman", serif`, 86, W - 220); c.fillText('SOUTH CAMPUS', W / 2, 360);
  }, renderer);
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.96).translate(0, 1.45, 0.356), signMat(tex, patch)));
  g.add(new THREE.Mesh(mergeGeometries([box(4.2, 0.4, 0.12, 0, 0, 1.25), box(0.12, 0.4, 0.9, -2.04, 0, 0.85), box(0.12, 0.4, 0.9, 2.04, 0, 0.85)]), stone));
  return g;
}

function bandSign(text, style, width, renderer, patch, M) {
  const g = new THREE.Group();
  const red = style === 'redBand';
  const tex = canvasTex(Math.round(width * 160), 112, (c, W, H) => {
    c.fillStyle = red ? '#b3262a' : '#f3f1ea'; c.fillRect(0, 0, W, H);
    c.fillStyle = red ? '#ffffff' : '#1b1b1d'; c.textAlign = 'center'; c.textBaseline = 'middle';
    fitText(c, text, `800 {s}px ${LATIN}`, 78, W - 40); c.fillText(text, W / 2, H / 2 + 3);
  }, renderer);
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(width, 0.7).translate(0, 0, 0.09), signMat(tex, patch)));
  g.add(new THREE.Mesh(box(width + 0.1, 0.78, 0.16, 0, -0.39), red ? M.red : M.plaster));
  // entrance canopy slab under the board
  g.add(new THREE.Mesh(box(width + 0.6, 0.16, 1.6, 0, -0.62, 0.7), M.plaster));
  return g;
}

/** The wall of a footprint that faces the nearest road: its midpoint and outward normal. */
function roadFacingWall(S, pts) {
  const area = pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
  const o = area > 0 ? 1 : -1;   // CCW: outward normal is (dy, -dx)
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 6) continue;
    const nx = o * dy / L, ny = -o * dx / L;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const d = nearestRoad(S, mx + nx * 3, my + ny * 3).d;
    if (!best || d < best.d) best = { d, x: mx, y: my, nx, ny, L };
  }
  return best;
}

// ---------------------------------------------------------------- placement
/**
 * @param {object} o
 * @param {object} o.S          scene.json (after the zone cut)
 * @param {(m: THREE.Material) => void} [o.patch]
 * @param {THREE.WebGLRenderer} [o.renderer]
 * @returns {{ group: THREE.Group, posts: number[][], spawn: object|null }}  posts: [x, y(north), radius]
 *   for collision; spawn: a spot 7 m outside the main gate and the direction into the campus
 */
export function createLandmarks({ S, patch, renderer }) {
  const M = mats(patch);
  const group = new THREE.Group();
  group.name = 'survey_landmarks';
  const posts = [];
  let spawn = null;   // in front of the main gate, outside, facing in
  const inArea = (x, y) => !S.zone || pip(x, y, S.zone);
  const campus = centroid(S.zone || S.campus);
  /** Put `obj` (local z = its front) at scene (x, y) facing scene direction (fx, fy). */
  const place = (obj, x, y, fx, fy, ground = 0.22) => {
    obj.position.set(x, ground, -y);
    obj.rotation.y = Math.atan2(fx, -fy);
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.add(obj);
  };

  for (const gt of SURVEY.gates) {
    const [x, y] = toXY(S, gt.lat, gt.lon);
    if (!inArea(x, y)) continue;
    const r = nearestRoad(S, x, y, DRIVE);
    let [ux, uy] = r.u;
    // `out` = along the road, away from the campus
    if ((x - campus[0]) * ux + (y - campus[1]) * uy < 0) { ux = -ux; uy = -uy; }
    const nx = -uy, ny = ux;                              // across the road
    const width = Math.max(4.5, r.w + 1);
    place(gate(width, M), x, y, ux, uy);
    const half = width / 2 + 0.45;
    posts.push([x + nx * half, y + ny * half, 0.45], [x - nx * half, y - ny * half, 0.45]);
    if (gt.booth) {
      const bx = x + nx * (half + 1.6) - ux * 1.2, by = y + ny * (half + 1.6) - uy * 1.2;
      place(guardBooth(M), bx, by, ux, uy);
      posts.push([bx, by, 1.15]);
    }
    if (gt.sign && !spawn) spawn = { x: x + ux * 7, y: y + uy * 7, ix: -ux, iy: -uy };
    if (gt.sign) {
      const sx = x - nx * (half + 1.7) + ux * 0.6, sy = y - ny * (half + 1.7) + uy * 0.6;
      place(duPylon(M, renderer, patch), sx, sy, ux, uy);
      posts.push([sx, sy, 0.95]);
    }
  }

  for (const m of SURVEY.monuments) {
    const [x, y] = toXY(S, m.lat, m.lon);
    if (!inArea(x, y)) continue;
    // set back 4 m from the nearest road edge, facing it
    const r = nearestRoad(S, x, y, DRIVE);
    const [ux, uy] = r.u;
    let fx = -uy, fy = ux;
    if (nearestRoad(S, x + fx * 0.5, y + fy * 0.5, DRIVE).d > r.d) { fx = -fx; fy = -fy; }
    const back = r.w / 2 + 4 - r.d;
    const sx = x - fx * back, sy = y - fy * back;
    place(duStone(M, renderer, patch), sx, sy, fx, fy);
    posts.push([sx - fy * 1.5, sy + fx * 1.5, 0.6], [sx, sy, 0.6], [sx + fy * 1.5, sy - fx * 1.5, 0.6]);
  }

  for (const s of SURVEY.buildingSigns) {
    const b = S.buildings.find((bd) => bd.name === s.building);
    if (!b) continue;
    const wall = roadFacingWall(S, b.pts);
    if (!wall) continue;
    const width = Math.min(7, Math.max(4, wall.L * 0.45));
    const sign = bandSign(s.text, s.style, width, renderer, patch, M);
    place(sign, wall.x + wall.nx * 0.12, wall.y + wall.ny * 0.12, wall.nx, wall.ny, 0.22 + 3.35);
  }

  for (const p of SURVEY.props) {
    const [x, y] = toXY(S, p.lat, p.lon);
    if (!inArea(x, y)) continue;
    const r = nearestRoad(S, x, y, DRIVE);
    // face the nearest road
    const [ux, uy] = r.u;
    let fx = -uy, fy = ux;
    const toRoadSide = r.d > 0.01;
    if (toRoadSide) {
      // pick the normal that points from the prop toward the road
      const test = nearestRoad(S, x + fx * 0.5, y + fy * 0.5, DRIVE);
      if (test.d > r.d) { fx = -fx; fy = -fy; }
    }
    const build = {
      policeBoard: () => [policeBoard(M, renderer, patch), 0.3],
      busShelter: () => [busShelter(M, renderer, patch), 0],
      foodCart: () => [foodCart(M, renderer, patch), 0.9],
      kiosk: () => [kiosk(M, p.tint), 1.0],
      dustbins: () => [dustbins(M), 0.5],
      handPump: () => [handPump(M), 0.3],
    }[p.type];
    if (!build) continue;
    const [obj, rad] = build();
    place(obj, x, y, fx, fy);
    if (rad) posts.push([x, y, rad]);
  }
  return { group, posts, spawn };
}
