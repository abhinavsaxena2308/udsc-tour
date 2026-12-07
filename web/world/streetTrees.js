// The planted trees along the campus roads and by the buildings (the kikar woodland is
// kikar.js): Delhi's avenue species, generated at startup in the vegetation format (unit
// height, base at y = 0, indexed, flat-shaded, COLOR_0 rgb = shade, a = 1 foliage / 0 bark,
// crown inside |x|, |z| <= 0.48 for the billboard atlas).
//
//   neem      straight trunk, a few upswept limbs, a dense rounded crown
//   ashoka    Polyalthia pendula: a narrow column of drooping leaves, trunk hidden
//   peepal    thick pale trunk, wide limbs, a broad lumpy dome (the canopy map's tall trees)
//   gulmohar  limbs spreading near-flat into a wide, thin umbrella of feathery leaves
//
// Crowns are many small leaf plates placed on and just inside an envelope, shaded darker
// toward the bottom and the inside, so a crown reads as a mass with depth, not a blob.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const OCT = new THREE.OctahedronGeometry(1, 0).attributes.position;

function builder(seed, bark) {
  const R = rng(seed);
  const pos = [], col = [];
  const tri = (a, b, c, rgb, alpha) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(rgb[0], rgb[1], rgb[2], alpha); };

  function tube(points, radii, sides = 5) {
    const rings = points.map((p, i) => {
      const dir = (i < points.length - 1 ? points[i + 1].clone().sub(p) : p.clone().sub(points[i - 1])).normalize();
      const side = Math.abs(dir.y) < 0.95 ? v3(0, 1, 0) : v3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(dir, side).normalize();
      const w = new THREE.Vector3().crossVectors(dir, u).normalize();
      const ring = [];
      for (let k = 0; k < sides; k++) { const a = (k / sides) * Math.PI * 2; ring.push(p.clone().addScaledVector(u, Math.cos(a) * radii[i]).addScaledVector(w, Math.sin(a) * radii[i])); }
      return ring;
    });
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sides; k++) {
      const a = rings[i][k], b = rings[i][(k + 1) % sides], c = rings[i + 1][(k + 1) % sides], d = rings[i + 1][k];
      tri(a.toArray(), b.toArray(), c.toArray(), bark, 0);
      tri(a.toArray(), c.toArray(), d.toArray(), bark, 0);
    }
  }
  function limb(p, dir, length, segs, bend, droop = 0) {
    const pts = [p.clone()]; const d = dir.clone().normalize(); let cur = p.clone();
    for (let i = 0; i < segs; i++) {
      d.x += (R() - 0.5) * bend; d.z += (R() - 0.5) * bend; d.y += (R() - 0.5) * bend * 0.4 - droop * (i / segs);
      d.normalize(); cur = cur.clone().addScaledVector(d, length / segs); pts.push(cur);
    }
    return pts;
  }
  /** A leaf plate: flattened, jittered octahedron, tilted (droop < 0 hangs it). */
  function plate(c, r, h, shade, tilt = (R() - 0.5) * 0.6) {
    const yaw = R() * Math.PI * 2, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const j = [0.75 + R() * 0.5, 0.75 + R() * 0.5, 0.8 + R() * 0.4];
    const at = (i) => {
      const lx = OCT.getX(i) * r * j[0], lz = OCT.getZ(i) * r * j[1], ly = OCT.getY(i) * h * j[2] + lx * tilt;
      return [c.x + lx * cy - lz * sy, c.y + ly, c.z + lx * sy + lz * cy];
    };
    for (let i = 0; i < OCT.count; i += 3) tri(at(i), at(i + 1), at(i + 2), [shade, shade, shade], 1);
  }
  /**
   * Fill a crown envelope with leaf plates.
   * @param {(u:number, v:number) => {p:THREE.Vector3, out:number, up:number}} sample  point in the
   *   envelope for random (u, v); out = 0 core .. 1 surface, up = 0 bottom .. 1 top
   */
  function crown(n, sample, plateR, plateH, tilt) {
    for (let i = 0; i < n; i++) {
      const { p, out, up } = sample(R(), R());
      // light from above and outside: dark core and underside give the crown its volume
      const shade = 0.5 + 0.35 * up + 0.3 * out + (R() - 0.5) * 0.12;
      plate(p, plateR * (0.75 + R() * 0.5), plateH, shade, tilt === undefined ? (R() - 0.5) * 0.6 : tilt + (R() - 0.5) * 0.3);
    }
  }
  function finish() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.computeBoundingBox();
    const bb = g.boundingBox, sy = 1 / bb.max.y;
    const ext = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x), Math.abs(bb.min.z), Math.abs(bb.max.z)) * sy;
    const sxz = sy * Math.min(1, 0.48 / ext);
    g.scale(sxz, sy, sxz);
    g.computeVertexNormals();
    const n = g.attributes.position.count;
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(n).map((_, i) => i) : new Uint16Array(n).map((_, i) => i), 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
  return { R, tube, limb, plate, crown, finish };
}

/** A point in an ellipsoid shell (centre c, radii r); denser toward the surface. */
function ellipsoid(R, c, r, lump = 0.12) {
  return (u, v) => {
    const th = u * Math.PI * 2, ph = Math.acos(1 - 2 * Math.pow(v, 0.85));   // a little top-heavy
    const out = 0.55 + 0.45 * Math.sqrt(R());
    const wob = 1 + (R() - 0.5) * lump * 2;
    const d = v3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
    return { p: v3(c.x + d.x * r.x * out * wob, c.y + d.y * r.y * out * wob, c.z + d.z * r.z * out * wob), out: (out - 0.55) / 0.45, up: (d.y + 1) / 2 };
  };
}

function neem(seed) {
  const B = builder(seed, [0.085, 0.07, 0.058]);
  const { R } = B;
  const top = 0.3 + R() * 0.06;
  const trunk = B.limb(v3(0, 0, 0), v3((R() - 0.5) * 0.1, 1, (R() - 0.5) * 0.1), top, 3, 0.12);
  B.tube(trunk, trunk.map((_, i) => 0.036 - i * 0.003));
  const head = trunk[trunk.length - 1];
  const nL = 4 + Math.floor(R() * 2), az0 = R() * 6.283;
  for (let i = 0; i < nL; i++) {
    const az = az0 + (i / nL) * 6.283 + (R() - 0.5) * 0.5;
    const l = B.limb(head, v3(Math.sin(az) * 0.8, 1.1, Math.cos(az) * 0.8), 0.22 + R() * 0.1, 3, 0.4);
    B.tube(l, l.map((_, k) => 0.02 - k * 0.004));
  }
  B.crown(185, ellipsoid(R, v3(0, 0.63, 0), v3(0.4, 0.33, 0.4)), 0.056, 0.018);
  return B.finish();
}

function ashoka(seed) {
  const B = builder(seed, [0.07, 0.06, 0.05]);
  const { R } = B;
  const trunk = [v3(0, 0, 0), v3(0, 0.5, 0), v3((R() - 0.5) * 0.02, 0.95, (R() - 0.5) * 0.02)];
  B.tube(trunk, [0.03, 0.022, 0.01]);
  // a tall, narrow column; leaves hang down from the axis
  const y0 = 0.06;
  B.crown(175, (u, v) => {
    const y = y0 + (1 - y0) * Math.pow(v, 0.9);
    const t = (y - y0) / (1 - y0);
    const rad = (0.15 * Math.pow(1 - t, 0.55) + 0.025) * (0.6 + 0.4 * Math.sqrt(R()));
    const a = u * 6.283;
    return { p: v3(Math.cos(a) * rad, y, Math.sin(a) * rad), out: Math.min(1, rad / 0.15), up: t };
  }, 0.04, 0.016, -0.9);
  return B.finish();
}

function peepal(seed) {
  const B = builder(seed, [0.16, 0.15, 0.13]);
  const { R } = B;
  const trunk = B.limb(v3(0, 0, 0), v3(0, 1, 0), 0.28, 2, 0.15);
  B.tube(trunk, [0.06, 0.05, 0.042], 6);
  const head = trunk[trunk.length - 1];
  const nL = 5 + Math.floor(R() * 2), az0 = R() * 6.283;
  const tips = [];
  for (let i = 0; i < nL; i++) {
    const az = az0 + (i / nL) * 6.283 + (R() - 0.5) * 0.4;
    const l = B.limb(head, v3(Math.sin(az), 0.75 + R() * 0.3, Math.cos(az)), 0.3 + R() * 0.08, 3, 0.35);
    B.tube(l, l.map((_, k) => 0.03 - k * 0.006));
    tips.push(l[l.length - 1]);
  }
  // a broad dome made of overlapping lobes over the limb ends
  for (const t of tips) B.crown(42, ellipsoid(R, v3(t.x * 0.8, 0.62 + (R() - 0.5) * 0.06, t.z * 0.8), v3(0.22, 0.2, 0.22), 0.18), 0.06, 0.02);
  B.crown(60, ellipsoid(R, v3(0, 0.7, 0), v3(0.3, 0.26, 0.3)), 0.06, 0.02);
  return B.finish();
}

function gulmohar(seed) {
  const B = builder(seed, [0.11, 0.095, 0.08]);
  const { R } = B;
  const trunk = B.limb(v3(0, 0, 0), v3((R() - 0.5) * 0.15, 1, (R() - 0.5) * 0.15), 0.4, 3, 0.2);
  B.tube(trunk, trunk.map((_, i) => 0.034 - i * 0.004));
  const head = trunk[trunk.length - 1];
  const nL = 5, az0 = R() * 6.283;
  for (let i = 0; i < nL; i++) {
    const az = az0 + (i / nL) * 6.283 + (R() - 0.5) * 0.5;
    const l = B.limb(head, v3(Math.sin(az), 0.45 + R() * 0.2, Math.cos(az)), 0.36 + R() * 0.08, 3, 0.4, 0.1);
    B.tube(l, l.map((_, k) => 0.02 - k * 0.0045));
  }
  // wide thin umbrella, feathery (many small flat plates)
  B.crown(200, ellipsoid(R, v3(0, 0.74, 0), v3(0.47, 0.17, 0.47), 0.15), 0.045, 0.012, 0);
  return B.finish();
}

export const STREET = {
  neem: ['tree_neem0', 'tree_neem1', 'tree_neem2'],
  ashoka: ['tree_ashoka0', 'tree_ashoka1'],
  peepal: ['tree_peepal0', 'tree_peepal1'],
  gulmohar: ['tree_gulmohar0', 'tree_gulmohar1'],
};

/** Every street-tree model by name. */
export function streetTreeGeometries() {
  const out = {};
  STREET.neem.forEach((n, i) => { out[n] = neem(101 + i); });
  STREET.ashoka.forEach((n, i) => { out[n] = ashoka(201 + i); });
  STREET.peepal.forEach((n, i) => { out[n] = peepal(301 + i); });
  STREET.gulmohar.forEach((n, i) => { out[n] = gulmohar(401 + i); });
  return out;
}
