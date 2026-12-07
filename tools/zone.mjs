// Cut the tour down to the area in data/zone.json (the outline the user drew on Google Maps).
//
//   node tools/zone.mjs            (npm run zone)    after convert.py + Blender + compress
//
// scene.json
//   buildings, trees, bushes, POIs   kept when they stand inside the outline (`zone`)
//   roads                            cut where they cross the outline grown by 12 m (`clip`),
//                                    so roads drawn along the outline keep their full width
//   areas, walls                     kept when their centre is inside `clip`
//   bounds                           shrink to `clip` plus a margin; `zone` (the clip polygon)
//                                    is added for the runtime walk limit
// campus.glb
//   building meshes (_BID)           whole buildings kept or dropped as in scene.json, ids
//                                    renumbered to the new building order
//   roads, paths, kerbs, areas       triangles cut exactly along `clip` (attributes interpolated)
//   ground                           left as it is: the land carries on, empty, past the edge
//
// Blender is not needed. The coordinates are scene metres (x east, y north); glTF z = -y.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCENE = path.join(ROOT, 'web', 'assets', 'scene.json');
const CAMPUS = path.join(ROOT, 'web', 'assets', 'campus.glb');
const Z = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'zone.json'), 'utf8'));
const ZONE = Z.zone.xy, CLIP = Z.clip.xy;
const FORCE = process.argv.includes('--force');

// ---------------------------------------------------------------- geometry helpers
function pip(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const centroid = (pts) => pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
const r2 = (v) => Math.round(v * 100) / 100;
/** Parameters t in (0, 1) where segment a-b crosses the polygon's edges. */
function crossings(a, b, poly) {
  const out = [];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[j], q = poly[i];
    const ex = q[0] - p[0], ey = q[1] - p[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / den;
    const u = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / den;
    if (t > 1e-9 && t < 1 - 1e-9 && u >= 0 && u <= 1) out.push(t);
  }
  return out.sort((m, n) => m - n);
}
/** Split a polyline into the runs that lie inside the polygon. */
function clipPolyline(pts, poly) {
  const runs = [];
  let cur = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ts = [0, ...crossings(a, b, poly), 1];
    for (let k = 0; k < ts.length - 1; k++) {
      const t0 = ts[k], t1 = ts[k + 1], tm = (t0 + t1) / 2;
      const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const mid = at(tm);
      if (pip(mid[0], mid[1], poly)) {
        if (!cur) { cur = [at(t0)]; runs.push(cur); }
        cur.push(at(t1));
      } else cur = null;
    }
  }
  const len = (r) => r.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - r[i - 1][0], p[1] - r[i - 1][1]) : 0), 0);
  return runs.filter((r) => len(r) > 2).map((r) => r.map((p) => [r2(p[0]), r2(p[1])]));
}

// ---------------------------------------------------------------- scene.json
const S = JSON.parse(fs.readFileSync(SCENE, 'utf8'));
if (S.zone && !FORCE) {
  console.log('scene.json is already cut to the zone (run convert.py again first, or pass --force)');
  process.exit(0);
}
const before = { buildings: S.buildings.length, roads: S.roads.length, areas: S.areas.length, trees: S.trees.length, bushes: S.bushes.length, pois: S.pois.length };
const keepB = S.buildings.map((b) => { const c = centroid(b.pts); return pip(c[0], c[1], ZONE); });
const newBid = new Float32Array(S.buildings.length + 1);   // old 1-based id -> new 1-based id (0 = dropped)
let nb = 0;
keepB.forEach((k, i) => { if (k) newBid[i + 1] = ++nb; });
S.buildings = S.buildings.filter((_, i) => keepB[i]);
S.roads = S.roads.flatMap((r) => clipPolyline(r.pts, CLIP).map((pts) => ({ ...r, pts })));
S.areas = S.areas.filter((a) => { const c = centroid(a.pts); return pip(c[0], c[1], CLIP); });
S.walls = S.walls.filter((w) => { const c = centroid(w.pts); return pip(c[0], c[1], CLIP); });
S.trees = S.trees.filter((t) => pip(t[0], t[1], ZONE));
S.bushes = S.bushes.filter((t) => pip(t[0], t[1], ZONE));
S.pois = S.pois.filter((p) => pip(p.x, p.y, ZONE));
{
  const xs = CLIP.map((p) => p[0]), ys = CLIP.map((p) => p[1]), M = 60;
  S.bounds = [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M].map((v) => Math.round(v * 10) / 10);
}
S.zone = CLIP;
fs.writeFileSync(SCENE, JSON.stringify(S));
for (const k in before) console.log(`  ${k.padEnd(10)} ${String(before[k]).padStart(6)} -> ${S[k].length}`);

// ---------------------------------------------------------------- campus.glb
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});
const doc = await io.read(CAMPUS);
const CXZ = CLIP.map(([x, y]) => [x, -y]);   // the clip polygon in glTF x / z
const cb = { x0: Math.min(...CXZ.map((p) => p[0])), x1: Math.max(...CXZ.map((p) => p[0])), z0: Math.min(...CXZ.map((p) => p[1])), z1: Math.max(...CXZ.map((p) => p[1])) };
const FLAT = /^(area_|roads_|footpaths|sidewalks|kerbs|road_markings)/;

const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Zone polygon ∩ triangle (Sutherland–Hodgman, the convex triangle as the clipper). */
function clipToTriangle(tri, sign) {
  let poly = CXZ;
  for (let e = 0; e < 3 && poly.length; e++) {
    const P = tri[e], Q = tri[(e + 1) % 3];
    const inside = (X) => sign * cross2(P, Q, X) >= -1e-9;
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const A = poly[i], B = poly[(i + 1) % poly.length];
      const ia = inside(A), ib = inside(B);
      if (ia) out.push(A);
      if (ia !== ib) {
        const ca = cross2(P, Q, A), cbv = cross2(P, Q, B), t = ca / (ca - cbv);
        out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
      }
    }
    poly = out;
  }
  return poly.filter((p, i) => { const q = poly[(i + 1) % poly.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
}
/** Ear clipping; returns index triples or null if it gets stuck. */
function earcut(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) area += cross2([0, 0], poly[i], poly[(i + 1) % poly.length]);
  const o = Math.sign(area) || 1;
  const idx = poly.map((_, i) => i), tris = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      const cr = cross2(a, b, c) * o;
      if (cr < -1e-9) continue;
      if (cr <= 1e-9) { idx.splice(k, 1); cut = true; break; }        // collinear: drop the middle point
      let ok = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const p = poly[j];
        if (cross2(a, b, p) * o > 1e-9 && cross2(b, c, p) * o > 1e-9 && cross2(c, a, p) * o > 1e-9) { ok = false; break; }
      }
      if (ok) { tris.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break; }
    }
    if (!cut) return null;
  }
  if (idx.length === 3) tris.push([...idx]);
  return tris;
}

let dropped = 0, cut = 0;
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  const name = node.getName();
  if (!mesh || name === 'ground') continue;
  for (const prim of mesh.listPrimitives()) {
    const sems = prim.listSemantics();
    const acc = Object.fromEntries(sems.map((s) => [s, prim.getAttribute(s)]));
    const arr = Object.fromEntries(sems.map((s) => [s, acc[s].getArray()]));
    const size = Object.fromEntries(sems.map((s) => [s, acc[s].getElementSize()]));
    const pos = arr.POSITION;
    const ind = prim.getIndices() ? prim.getIndices().getArray() : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
    const bid = arr._BID;
    const out = Object.fromEntries(sems.map((s) => [s, []]));
    const outIdx = [];
    const remap = new Map();
    const copyVertex = (v) => {
      if (remap.has(v)) return remap.get(v);
      const n = out.POSITION.length / 3;
      for (const s of sems) for (let k = 0; k < size[s]; k++) out[s].push(arr[s][v * size[s] + k]);
      if (bid) out._BID[n] = newBid[Math.round(bid[v])] || 0;
      remap.set(v, n);
      return n;
    };
    const newVertex = (va, vb, vc, w) => {
      const n = out.POSITION.length / 3;
      for (const s of sems) {
        for (let k = 0; k < size[s]; k++) {
          const e = size[s];
          out[s].push(arr[s][va * e + k] * w[0] + arr[s][vb * e + k] * w[1] + arr[s][vc * e + k] * w[2]);
        }
        if (s === 'NORMAL') {
          const o = out[s].length - 3, l = Math.hypot(out[s][o], out[s][o + 1], out[s][o + 2]) || 1;
          out[s][o] /= l; out[s][o + 1] /= l; out[s][o + 2] /= l;
        }
      }
      return n;
    };
    const P = (v) => [pos[v * 3], pos[v * 3 + 2]];
    for (let t = 0; t < ind.length; t += 3) {
      const a = ind[t], b = ind[t + 1], c = ind[t + 2];
      if (bid) {
        // whole buildings: every vertex of a face carries the same id
        if (newBid[Math.round(bid[a])]) outIdx.push(copyVertex(a), copyVertex(b), copyVertex(c)); else dropped++;
        continue;
      }
      const A = P(a), B = P(b), C = P(c);
      const ar = cross2(A, B, C);
      const cx = (A[0] + B[0] + C[0]) / 3, cz = (A[1] + B[1] + C[1]) / 3;
      if (!FLAT.test(name) || Math.abs(ar) < 1e-4) {
        // walls, kerb faces, slivers: keep or drop on the centre
        if (pip(cx, cz, CXZ)) outIdx.push(copyVertex(a), copyVertex(b), copyVertex(c)); else dropped++;
        continue;
      }
      const tx0 = Math.min(A[0], B[0], C[0]), tx1 = Math.max(A[0], B[0], C[0]);
      const tz0 = Math.min(A[1], B[1], C[1]), tz1 = Math.max(A[1], B[1], C[1]);
      if (tx1 < cb.x0 || tx0 > cb.x1 || tz1 < cb.z0 || tz0 > cb.z1) { dropped++; continue; }
      const ins = [A, B, C].map((p) => pip(p[0], p[1], CXZ));
      let edgeHit = false;
      for (const [p, q] of [[A, B], [B, C], [C, A]]) if (crossings(p, q, CXZ).length) { edgeHit = true; break; }
      const polyIn = !edgeHit && CXZ.some((p) => p[0] >= tx0 && p[0] <= tx1 && p[1] >= tz0 && p[1] <= tz1 &&
        cross2(A, B, p) * ar > 0 && cross2(B, C, p) * ar > 0 && cross2(C, A, p) * ar > 0);
      if (!edgeHit && !polyIn) {
        if (ins[0]) outIdx.push(copyVertex(a), copyVertex(b), copyVertex(c)); else dropped++;
        continue;
      }
      // straddles the edge: cut it
      const poly = clipToTriangle([A, B, C], Math.sign(ar));
      const tris = poly.length >= 3 ? earcut(poly) : [];
      if (!tris) { if (pip(cx, cz, CXZ)) outIdx.push(copyVertex(a), copyVertex(b), copyVertex(c)); else dropped++; continue; }
      cut++;
      const bary = (p) => {
        const w0 = cross2(B, C, p) / ar, w1 = cross2(C, A, p) / ar;
        return [w0, w1, 1 - w0 - w1];
      };
      const vid = poly.map((p) => newVertex(a, b, c, bary(p)));
      for (const [i, j, k] of tris) {
        // keep the source triangle's winding
        const s = Math.sign(cross2(poly[i], poly[j], poly[k]));
        if (s === 0) continue;
        if (s === Math.sign(ar)) outIdx.push(vid[i], vid[j], vid[k]); else outIdx.push(vid[i], vid[k], vid[j]);
      }
    }
    for (const s of sems) acc[s].setArray(new (arr[s].constructor)(out[s]));
    const n = out.POSITION.length / 3;
    const idxArr = n > 65535 ? new Uint32Array(outIdx) : new Uint16Array(outIdx);
    if (prim.getIndices()) prim.getIndices().setArray(idxArr);
    else prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(doc.getRoot().listBuffers()[0]));
    if (!outIdx.length) { node.setMesh(null); mesh.dispose(); }
  }
}
// same Draco settings as tools/compress.mjs
doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
  method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
  encodeSpeed: 3, decodeSpeed: 5,
  quantizationBits: { POSITION: 16, NORMAL: 8, TEX_COORD: 14, COLOR: 8, GENERIC: 12 },
});
const b0 = fs.statSync(CAMPUS).size;
await io.write(CAMPUS, doc);
console.log(`campus.glb  ${(b0 / 1024).toFixed(0)} KB -> ${(fs.statSync(CAMPUS).size / 1024).toFixed(0)} KB   ${dropped} triangles dropped, ${cut} cut along the edge, ${nb} buildings kept`);
