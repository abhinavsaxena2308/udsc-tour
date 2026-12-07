// Kikar (vilayati babool, Prosopis juliflora): the tree of the Delhi Ridge woodland that fills
// South Campus (the survey's photo sphere by the library, docs/survey/REPORT.md). Thin,
// crooked, leaning stems, usually two or three from the base, forking into near-horizontal
// branches with drooping tips; a broad, open crown of small feathery clumps with sky between.
//
// Generated at startup in the vegetation format (tools/trees_pack.mjs): unit height, base at
// y = 0, indexed, flat-shaded, COLOR_0 rgb = base colour, a = 1 on foliage / 0 on bark (the
// per-tree tint lands on foliage only). The crown is kept inside |x|, |z| <= 0.48 so the
// billboard atlas does not crop it; the tree is widened per instance instead.
import * as THREE from 'three';

const BARK = [0.085, 0.066, 0.05];   // dark grey-brown, linear
const SIDES = 5;

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * One kikar tree.
 * @param {number} seed
 * @returns {THREE.BufferGeometry}
 */
export function kikarGeometry(seed) {
  const R = rng(seed * 7919 + 13);
  const pos = [], col = [];
  const tri = (a, b, c, rgb, alpha) => {
    pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) col.push(rgb[0], rgb[1], rgb[2], alpha);
  };
  const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

  /** Tapered 5-sided tube along a polyline of points with radii. */
  function tube(points, radii) {
    const rings = points.map((p, i) => {
      const dir = (i < points.length - 1 ? points[i + 1].clone().sub(p) : p.clone().sub(points[i - 1])).normalize();
      const side = Math.abs(dir.y) < 0.95 ? v3(0, 1, 0) : v3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(dir, side).normalize();
      const w = new THREE.Vector3().crossVectors(dir, u).normalize();
      const ring = [];
      for (let k = 0; k < SIDES; k++) {
        const a = (k / SIDES) * Math.PI * 2;
        ring.push(p.clone().addScaledVector(u, Math.cos(a) * radii[i]).addScaledVector(w, Math.sin(a) * radii[i]));
      }
      return ring;
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let k = 0; k < SIDES; k++) {
        const a = rings[i][k], b = rings[i][(k + 1) % SIDES], c = rings[i + 1][(k + 1) % SIDES], d = rings[i + 1][k];
        tri(a.toArray(), b.toArray(), c.toArray(), BARK, 0);
        tri(a.toArray(), c.toArray(), d.toArray(), BARK, 0);
      }
    }
  }

  /** A crooked limb from p along dir: returns the points (with random bends, optional droop). */
  function limb(p, dir, length, segs, bend, droop) {
    const pts = [p.clone()];
    const d = dir.clone().normalize();
    let cur = p.clone();
    for (let i = 0; i < segs; i++) {
      d.x += (R() - 0.5) * bend; d.z += (R() - 0.5) * bend; d.y += (R() - 0.5) * bend * 0.5 - droop * (i / segs);
      d.normalize();
      cur = cur.clone().addScaledVector(d, length / segs);
      pts.push(cur);
    }
    return pts;
  }

  /** One leaf plate: a flat, jittered octahedron (8 faces), tilted a little. */
  const oct = new THREE.OctahedronGeometry(1, 0).attributes.position   // polyhedra are non-indexed already;
  function plate(c, r, h) {
    const yaw = R() * Math.PI * 2, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const tilt = (R() - 0.5) * 0.5;
    const shade = 0.85 + R() * 0.3;
    const j = [0.75 + R() * 0.5, 0.75 + R() * 0.5, 0.8 + R() * 0.4];
    const at = (i) => {
      const lx = oct.getX(i) * r * j[0], lz = oct.getZ(i) * r * j[1], ly = oct.getY(i) * h * j[2] + lx * tilt;
      return [c.x + lx * cy - lz * sy, c.y + ly, c.z + lx * sy + lz * cy];
    };
    for (let i = 0; i < oct.count; i += 3) tri(at(i), at(i + 1), at(i + 2), [shade, shade, shade], 1);
  }
  /** A feathery foliage clump: several small leaf plates scattered around a point, sky between. */
  function clump(c, rx, ry, rz) {
    const n = 3 + Math.floor(R() * 3);
    for (let i = 0; i < n; i++) {
      const a = R() * Math.PI * 2, d = Math.sqrt(R());
      plate(c.clone().add(v3(Math.cos(a) * rx * d, (R() - 0.4) * ry * 1.2, Math.sin(a) * rz * d)), 0.045 + R() * 0.035, 0.014 + R() * 0.01);
    }
  }

  // stems: 1-3 from the base, leaning apart
  const nStems = R() < 0.15 ? 1 : 2 + (R() < 0.45 ? 1 : 0);
  const az0 = R() * Math.PI * 2;
  for (let s = 0; s < nStems; s++) {
    const az = az0 + (s / nStems) * Math.PI * 2 + (R() - 0.5) * 0.8;
    const lean = nStems === 1 ? 0.12 + R() * 0.15 : 0.25 + R() * 0.35;
    const dir = v3(Math.sin(az) * lean, 1, Math.cos(az) * lean);
    const base = v3((R() - 0.5) * 0.04, 0, (R() - 0.5) * 0.04);
    const stemLen = 0.42 + R() * 0.16;
    const stem = limb(base, dir, stemLen, 4, 0.5, 0);
    tube(stem, stem.map((_, i) => 0.017 - i * 0.0022));
    const top = stem[stem.length - 1];
    clump(top.clone().add(v3(0, 0.06, 0)), 0.14 + R() * 0.06, 0.06 + R() * 0.03, 0.14 + R() * 0.06);
    // branches fork out near-horizontally, tips droop
    const nBr = 2 + Math.floor(R() * 2);
    for (let b = 0; b < nBr; b++) {
      const baz = az + (b / nBr - 0.5) * 2.4 + (R() - 0.5) * 0.6;
      const elev = 0.35 + R() * 0.45;
      const bdir = v3(Math.sin(baz), elev, Math.cos(baz));
      const from = stem[2 + Math.floor(R() * 2)];
      const br = limb(from, bdir, 0.24 + R() * 0.16, 3, 0.6, 0.55);
      tube(br, br.map((_, i) => 0.008 - i * 0.0016));
      // clumps strung along the branch, the biggest at the tip, gaps between
      const tip = br[br.length - 1];
      clump(tip, 0.13 + R() * 0.07, 0.055 + R() * 0.03, 0.13 + R() * 0.07);
      const mid = br[2];
      if (R() < 0.8) clump(mid.clone().add(v3(0, 0.03, 0)), 0.09 + R() * 0.05, 0.045 + R() * 0.02, 0.09 + R() * 0.05);
      // a drooping sprig hanging below the tip
      if (R() < 0.5) clump(tip.clone().add(v3(0, -0.06, 0)), 0.06, 0.05, 0.06);
    }
  }

  // to the vegetation frame: base at 0, unit height, crown inside the atlas window
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const sy = 1 / bb.max.y;
  const ext = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x), Math.abs(bb.min.z), Math.abs(bb.max.z)) * sy;
  const sxz = sy * Math.min(1, 0.48 / ext);
  g.scale(sxz, sy, sxz);
  g.computeVertexNormals();   // non-indexed: flat facets, like the Kenney models
  const n = g.attributes.position.count;
  g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(n).map((_, i) => i) : new Uint16Array(n).map((_, i) => i), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** How much wider than the unit-height model each kikar is drawn (its crown is broad). */
export const KIKAR_WIDEN = [1.25, 1.6];

/**
 * Turn the woodland trees into kikar: trees standing away from roads and buildings and no
 * taller than a kikar grows (the canopy map's tall trees are the planted neem / peepal / jamun
 * along the roads). Sets kind 3, whose scale is the height in metres (vegetation.js OLD_TOP[3] = 1).
 * @param {object} S  scene.json (after the zone cut and the edge belt)
 * @returns {number} how many trees became kikar
 */
export function markKikar(S, { roadGap = 7, buildingGap = 5, maxHeight = 10.5 } = {}) {
  const OLD_TOP = [7.2, 9.4, 7.4];
  const segs = [];
  for (const r of S.roads) for (let i = 0; i < r.pts.length - 1; i++) segs.push([r.pts[i], r.pts[i + 1], (r.w || 4) / 2]);
  for (const b of S.buildings) for (let i = 0; i < b.pts.length; i++) segs.push([b.pts[i], b.pts[(i + 1) % b.pts.length], 0, true]);
  // bucket the segments on a 30 m grid so each tree only checks its neighbourhood
  const C = 30, grid = new Map();
  const key = (i, j) => i * 100003 + j;
  for (const s of segs) {
    const [a, b] = s;
    for (let i = Math.floor(Math.min(a[0], b[0]) / C) - 1; i <= Math.floor(Math.max(a[0], b[0]) / C) + 1; i++)
      for (let j = Math.floor(Math.min(a[1], b[1]) / C) - 1; j <= Math.floor(Math.max(a[1], b[1]) / C) + 1; j++) {
        const k = key(i, j);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(s);
      }
  }
  let n = 0;
  for (const t of S.trees) {
    if (t[3] === 3) continue;
    const height = t[2] * OLD_TOP[t[3]];
    if (height > maxHeight) continue;
    const [x, y] = t;
    let near = false;
    for (const [a, b, hw, isB] of grid.get(key(Math.floor(x / C), Math.floor(y / C))) || []) {
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
      const d = Math.hypot(x - a[0] - u * dx, y - a[1] - u * dy) - hw;
      if (d < (isB ? buildingGap : roadGap)) { near = true; break; }
    }
    if (near) continue;
    // kikar rarely tops 8 m; the canopy map's 9-10 m woodland trees come down a little
    t[2] = Math.round(Math.min(8.5, height * 0.85) * 100) / 100;
    t[3] = 3;
    n++;
  }
  return n;
}
