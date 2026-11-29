// Birds: pigeon flocks circling the greens and the market, crows perched on parapets and
// rooftop water tanks, and pigeons pecking on the ground. Every bird is one instance of one
// small generated mesh (~40 triangles), so all of them are a single draw call, no shadows.
//
// Wings flap in the vertex shader (per-instance phase, rate, amplitude, fold); the head
// bobs for pecking. No model is downloaded.
//
//   flocks   closed loops over park / grass / pitch areas and the market, sampled every 4 m;
//            the altitude at each sample clears every roof within 18 m by 7 m+, so a flight
//            path never passes through a building
//   crows    2-4 on a parapet edge (y = building height) or one on a water tank; when the
//            player comes within ~9 m they fly a curved path to another free perch
//   ground   6-12 pigeons pecking on open ground off the carriageway; the player within 5 m
//            or a vehicle within 4 m sends them up to circle until it is clear, then they land
//
// Bird ambience (audio/ambiances.js) plays in the `lawn` zone: the campus and parks, which is
// where the flocks, most crows and the ground pigeons are placed.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DRIVABLE } from './roadgraph.js';

const FLY_DRAW = 320, SIT_DRAW = 160;   // drawing distances (flying birds are higher, read further)
const UPDATE = 450;                      // flocks / groups beyond this are frozen

// ---------------------------------------------------------------- geometry
// +z forward, y up, ~1 m long before scaling. aWing: signed distance factor out along a wing
// (0 = body); aHead: 1 for head vertices (pecking pivots them about the neck).
// Body and head are smooth ellipsoids, wings and tail flat; ~150 triangles.
function birdGeometry() {
  const parts = [];
  const part = (g, col, wing = null, head = 0) => {
    g = g.index ? g.toNonIndexed() : g;
    const n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill(0).flatMap(() => col), 3));
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing ? wing : new Array(n).fill(0), 1));
    g.setAttribute('aHead', new THREE.Float32BufferAttribute(new Array(n).fill(head), 1));
    if (g.attributes.uv) g.deleteAttribute('uv');
    parts.push(g);
  };
  const ellipsoid = (rx, ry, rz, x, y, z, ws = 10, hs = 7) => {
    const g = new THREE.SphereGeometry(1, ws, hs);
    g.scale(rx, ry, rz); g.translate(x, y, z);
    return g;
  };
  const flat = (pts) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
    g.computeVertexNormals();
    return g;
  };
  const body = [1, 1, 1], light = [1.15, 1.15, 1.15], tip = [0.55, 0.55, 0.6], beak = [0.85, 0.65, 0.35];
  part(ellipsoid(0.13, 0.13, 0.27, 0, 0.04, -0.02), body);                       // body
  part(ellipsoid(0.075, 0.075, 0.085, 0, 0.17, 0.25, 8, 6), light, null, 1);   // head
  part(flat([[-0.015, 0.165, 0.32], [0.015, 0.165, 0.32], [0, 0.155, 0.41]]), beak, null, 1);
  part(flat([[-0.07, 0.06, -0.22], [0.07, 0.06, -0.22], [0, 0.07, -0.5], [0.07, 0.06, -0.22], [-0.07, 0.06, -0.22], [0, 0.07, -0.5]]), tip);
  for (const s of [-1, 1]) {
    // a wing: two triangles from the shoulder out to a swept-back tip, darker at the tip
    const sh0 = [0.07 * s, 0.09, 0.1], sh1 = [0.07 * s, 0.09, -0.14], mid = [0.32 * s, 0.09, -0.02], tipP = [0.58 * s, 0.09, -0.2];
    part(flat([sh0, sh1, mid]), body, [0.12, 0.12, 0.55].map((v) => v * s));
    part(flat([sh1, tipP, mid]), tip, [0.12, 1, 0.55].map((v) => v * s));
  }
  return mergeGeometries(parts);
}

/**
 * @param {object} o
 * @param {object} o.scene        scene.json
 * @param {THREE.Mesh} [o.tanks]  the map's `water_tanks` mesh (tank tops become perches)
 * @param {(x:number,z:number,r:number,trunks?:boolean)=>boolean} o.blocked
 * @param {number} o.ground       path surface height
 * @param {()=>number} o.rand
 * @param {(m: THREE.Material) => void} [o.patch]
 */
export function createBirds({ scene: S, tanks, blocked, ground, rand, patch }) {
  // ---------------------------------------------------------------- roof heights
  const CELL = 30, bgrid = new Map();
  const blds = S.buildings.map((b) => {
    const pts = b.pts.map(([x, y]) => [x, -y]);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, cx = 0, cz = 0;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); cx += x; cz += z; }
    const o = { pts, h: b.h, x0, x1, z0, z1, cx: cx / pts.length, cz: cz / pts.length, campus: b.campus };
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = i * 100003 + j;
        if (!bgrid.has(k)) bgrid.set(k, []);
        bgrid.get(k).push(o);
      }
    return o;
  });
  /** tallest roof within r metres of (x, z) */
  function roofNear(x, z, r) {
    let h = 0;
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++)
        for (const b of bgrid.get(i * 100003 + j) || [])
          if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) h = Math.max(h, b.h);
    return h;
  }
  // distance past a drivable carriageway's edge (negative = on it)
  const RC = 20, rgrid = new Map();
  for (const r of S.roads) {
    if (!DRIVABLE.has(r.kind)) continue;
    for (let k = 1; k < r.pts.length; k++) {
      const a = [r.pts[k - 1][0], -r.pts[k - 1][1]], b = [r.pts[k][0], -r.pts[k][1]];
      for (let i = Math.floor((Math.min(a[0], b[0]) - 10) / RC); i <= Math.floor((Math.max(a[0], b[0]) + 10) / RC); i++)
        for (let j = Math.floor((Math.min(a[1], b[1]) - 10) / RC); j <= Math.floor((Math.max(a[1], b[1]) + 10) / RC); j++) {
          const key = i * 100003 + j;
          if (!rgrid.has(key)) rgrid.set(key, []);
          rgrid.get(key).push([a, b, r.w]);
        }
    }
  }
  const offRoad = (x, z, gap) => {
    for (const [a, b, w] of rgrid.get(Math.floor(x / RC) * 100003 + Math.floor(z / RC)) || []) {
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < w / 2 + gap) return false;
    }
    return true;
  };

  const birds = [];
  const PIGEON = [[0.2, 0.22, 0.27], [0.24, 0.25, 0.29], [0.15, 0.16, 0.2], [0.3, 0.3, 0.32], [0.2, 0.15, 0.12]];
  const CROW = [[0.06, 0.06, 0.07], [0.09, 0.085, 0.09]];
  const newBird = (kind) => {
    const pal = kind === 'crow' ? CROW : PIGEON;
    const b = {
      kind, x: 0, y: 0, z: 0, heading: rand() * 6.28, pitch: 0, bank: 0,
      scale: kind === 'crow' ? 0.46 + rand() * 0.06 : 0.33 + rand() * 0.04,
      color: pal[Math.floor(rand() * pal.length)], phase: rand() * 6.28, rate: 0, amp: 0, fold: 1, peck: 0, peckT: rand() * 5,
    };
    birds.push(b);
    return b;
  };

  // ---------------------------------------------------------------- flocks
  const areas = S.areas.filter((a) => a.kind === 'park' || a.kind === 'grass' || a.kind === 'pitch' || a.kind === 'college')
    .map((a) => {
      let cx = 0, cz = 0;
      for (const [x, y] of a.pts) { cx += x; cz -= y; }
      cx /= a.pts.length; cz /= a.pts.length;
      let area = 0;
      for (let i = 0, j = a.pts.length - 1; i < a.pts.length; j = i++) area += (a.pts[j][0] + a.pts[i][0]) * (a.pts[j][1] - a.pts[i][1]);
      return { cx, cz, size: Math.abs(area) / 2, kind: a.kind };
    })
    .sort((a, b) => b.size - a.size);
  // the market: the densest cluster of food POIs
  const food = S.pois.filter((p) => /restaurant|cafe|fast_food/.test(p.kind));
  let market = null;
  for (const p of food) {
    const n = food.filter((q) => Math.hypot(q.x - p.x, q.y - p.y) < 80).length;
    if (!market || n > market.n) market = { n, cx: p.x, cz: -p.y, size: 6000 };
  }
  // the campus itself first (that is where the bird ambience plays most), then the market,
  // then the largest greens; only loops that fit inside the map
  let campus = null;
  if (S.campus?.length) {
    let cx = 0, cz = 0;
    for (const [x, y] of S.campus) { cx += x; cz -= y; }
    campus = { cx: cx / S.campus.length, cz: cz / S.campus.length, size: 40000 };
  }
  const [BX0, BY0, BX1, BY1] = S.bounds;
  const inside = (a) => a.cx > BX0 + 40 && a.cx < BX1 - 40 && -a.cz > BY0 + 40 && -a.cz < BY1 - 40;
  const centres = [];
  for (const a of [...(campus ? [campus] : []), ...(market ? [market] : []), ...areas]) {
    if (centres.length >= 7) break;
    if (!inside(a)) continue;
    if (centres.some((c) => Math.hypot(c.cx - a.cx, c.cz - a.cz) < 160)) continue;
    centres.push(a);
  }
  const flocks = centres.map((c) => {
    const R = Math.max(28, Math.min(65, Math.sqrt(c.size) / 3));
    const K = 10, ctrl = [];
    for (let k = 0; k < K; k++) {
      const a = (k / K) * Math.PI * 2, r = R * (0.7 + rand() * 0.6);
      ctrl.push([c.cx + Math.cos(a) * r, c.cz + Math.sin(a) * r]);
    }
    // Catmull-Rom loop sampled every ~4 m, with a roof-clearing altitude per sample
    const pts = [];
    for (let k = 0; k < K; k++) {
      const p0 = ctrl[(k + K - 1) % K], p1 = ctrl[k], p2 = ctrl[(k + 1) % K], p3 = ctrl[(k + 2) % K];
      const seg = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), n = Math.max(2, Math.ceil(seg / 4));
      for (let i = 0; i < n; i++) {
        const t = i / n, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c2, d) => 0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
        const x = f(p0[0], p1[0], p2[0], p3[0]), z = f(p0[1], p1[1], p2[1], p3[1]);
        pts.push({ x, z, y: Math.max(16, roofNear(x, z, 18) + 7 + rand() * 2) });
      }
    }
    // smooth the altitude upward only (never below a sample's clearance)
    for (let pass = 0; pass < 3; pass++)
      for (let i = 0; i < pts.length; i++) {
        const a = pts[(i + pts.length - 1) % pts.length].y, b = pts[(i + 1) % pts.length].y;
        pts[i].y = Math.max(pts[i].y, (a + b) / 2 - 1.5);
      }
    const cum = [0];
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1], b = pts[i % pts.length];
      cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
    }
    const flock = { cx: c.cx, cz: c.cz, pts, cum, len: cum[cum.length - 1], s: rand() * 1000, speed: 8.5 + rand() * 2, members: [] };
    const n = 15 + Math.floor(rand() * 14);
    for (let i = 0; i < n; i++) {
      const b = newBird('pigeon');
      b.mode = 'flock'; b.flock = flock;
      b.lag = rand() * 14; b.ox = (rand() - 0.5) * 7; b.oy = (rand() - 0.5) * 3; b.wob = rand() * 6.28;
      b.rate = 9 + rand() * 3; b.amp = 0.9; b.fold = 0;
      flock.members.push(b);
    }
    return flock;
  });
  const pathAt = (f, s, out) => {
    s = ((s % f.len) + f.len) % f.len;
    let i = 1;
    while (i < f.cum.length - 1 && f.cum[i] < s) i++;
    const a = f.pts[i - 1], b = f.pts[i % f.pts.length], t = (s - f.cum[i - 1]) / (f.cum[i] - f.cum[i - 1] || 1);
    out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t; out.z = a.z + (b.z - a.z) * t;
    out.tx = b.x - a.x; out.tz = b.z - a.z;
    const l = Math.hypot(out.tx, out.tz) || 1;
    out.tx /= l; out.tz /= l;
    return out;
  };

  // ---------------------------------------------------------------- perches (crows)
  const perches = [];
  const nearGreen = (x, z) => areas.some((a) => Math.hypot(a.cx - x, a.cz - z) < 220);
  const cands = blds.filter((b) => b.h >= 5 && (b.campus || nearGreen(b.cx, b.cz)));
  for (let c = 0; c < 22 && cands.length; c++) {
    const b = cands[Math.floor(rand() * cands.length)];
    const i = Math.floor(rand() * b.pts.length), [ax, az] = b.pts[i], [bx, bz] = b.pts[(i + 1) % b.pts.length];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 3) continue;
    // outward normal of the edge (away from the centroid)
    let nx = (bz - az) / L, nz = -(bx - ax) / L;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if ((mx - b.cx) * nx + (mz - b.cz) * nz < 0) { nx = -nx; nz = -nz; }
    const n = 2 + Math.floor(rand() * 3), t0 = 0.2 + rand() * 0.4;
    for (let k = 0; k < n; k++) {
      const t = Math.min(0.95, t0 + k * (0.7 + rand() * 0.6) / L);
      perches.push({ x: ax + (bx - ax) * t - nx * 0.12, y: b.h, z: az + (bz - az) * t - nz * 0.12, heading: Math.atan2(nx, nz) + (rand() - 0.5) * 0.8, bird: null });
    }
  }
  if (tanks) {
    // tank tops: the highest vertices of each tank (grouped by building id)
    const pos = tanks.geometry.attributes.position, bid = tanks.geometry.attributes._bid;
    tanks.updateWorldMatrix(true, false);
    const tops = new Map(), v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(tanks.matrixWorld);
      const id = bid ? Math.round(bid.getX(i)) : Math.round(v.x / 3) * 7919 + Math.round(v.z / 3);
      const t = tops.get(id);
      if (!t || v.y > t.y + 0.01) tops.set(id, { x: v.x, y: v.y, z: v.z, n: 1, sx: v.x, sz: v.z });
      else if (Math.abs(v.y - t.y) < 0.01) { t.sx += v.x; t.sz += v.z; t.n++; }
    }
    const list = [...tops.values()].filter((t) => nearGreen(t.sx / t.n, t.sz / t.n));
    for (let k = 0; k < 18 && list.length; k++) {
      const t = list.splice(Math.floor(rand() * list.length), 1)[0];
      perches.push({ x: t.sx / t.n, y: t.y, z: t.sz / t.n, heading: rand() * 6.28, bird: null });
    }
  }
  for (const p of perches) {
    if (rand() < 0.3) continue;   // leave room to fly to
    const b = newBird('crow');
    b.mode = 'perch'; b.perch = p; p.bird = b;
    b.x = p.x; b.y = p.y; b.z = p.z; b.heading = p.heading; b.home = p.heading;
  }

  // ---------------------------------------------------------------- ground pigeons
  const groups = [];
  const spots = [];
  for (const a of areas) spots.push([a.cx, a.cz, 1]);
  for (const p of food) spots.push([p.x, -p.y, 0.6]);
  for (let tries = 0; groups.length < 14 && tries < 400; tries++) {
    const [sx, sz] = spots[Math.floor(rand() * spots.length)];
    const x = sx + (rand() - 0.5) * 50, z = sz + (rand() - 0.5) * 50;
    if (blocked(x, z, 2.5) || !offRoad(x, z, 1.5) || groups.some((g) => Math.hypot(g.x - x, g.z - z) < 40)) continue;
    const g = { x, z, mode: 'ground', t: 0, members: [], circleR: 8 + rand() * 4, alt: 6 + rand() * 4, spin: rand() < 0.5 ? 1 : -1 };
    const n = 6 + Math.floor(rand() * 7);
    for (let i = 0; i < n; i++) {
      const b = newBird('pigeon');
      b.mode = 'ground'; b.group = g;
      for (let k = 0; k < 10; k++) {
        b.hx = x + (rand() - 0.5) * 4.5; b.hz = z + (rand() - 0.5) * 4.5;
        if (!blocked(b.hx, b.hz, 0.2)) break;
      }
      b.x = b.hx; b.z = b.hz; b.y = ground; b.ang = rand() * 6.28; b.walkT = rand() * 3;
      g.members.push(b);
    }
    groups.push(g);
  }

  // ---------------------------------------------------------------- mesh
  const geo = birdGeometry();
  const max = birds.length;
  const iBird = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iBird', iBird);
  const uTime = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = `uniform float uTime; attribute float aWing; attribute float aHead; attribute vec4 iBird;
      vec3 birdPose(vec3 p) {
        float fold = iBird.w > 1.5 ? 1.0 : iBird.w;
        // wings: rotate about the body axis by the flap angle, folded wings pulled in
        if (abs(aWing) > 0.001) {
          float s = sign(aWing);
          float ang = sin(uTime * iBird.y + iBird.x) * iBird.z * 0.9 + 0.12;
          float px = 0.07 * s;
          vec2 q = vec2(p.x - px, p.y - 0.09);
          q.x *= mix(1.0, 0.16, fold);
          ang *= 1.0 - fold;
          float c = cos(ang), si = sin(ang) * s;
          p.x = px + q.x * c - q.y * si;
          p.y = 0.09 + q.x * si + q.y * c + 0.06 * fold;   // folded wings lie on the back
        }
        // head: pitch down about the neck when pecking (iBird.w >= 2 encodes peck amount)
        if (aHead > 0.5 && iBird.w > 1.5) {
          float a = (iBird.w - 2.0) * 1.1;
          vec2 q = vec2(p.z - 0.2, p.y - 0.1);
          float c = cos(a), si = sin(a);
          p.z = 0.2 + q.x * c + q.y * si;
          p.y = 0.1 - q.x * si + q.y * c;
        }
        return p;
      }
      ` + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = birdPose(transformed);`);
  };
  material.customProgramCacheKey = () => 'birds';
  patch?.(material);
  const mesh = new THREE.InstancedMesh(geo, material, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));   // create instanceColor before the first compile
  mesh.count = 0;
  mesh.name = 'birds';

  // ---------------------------------------------------------------- simulation
  const tmp = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
  const lerpA = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

  function flyTo(b, to) {
    // a curved hop: up and out from the start, over to above the target, down onto it
    const sx = b.x, sy = b.y, sz = b.z;
    const d = Math.hypot(to.x - sx, to.z - sz);
    const top = Math.max(sy, to.y) + 3 + d * 0.12;
    if (d < 1) {
      // nowhere free to go: a wide loop out and back to the same spot
      const a = b.heading + (Math.random() < 0.5 ? 1 : -1) * 1.2;
      b.flight = { p: [[sx, sy, sz], [sx + Math.sin(b.heading) * 22, sy + 7, sz + Math.cos(b.heading) * 22], [sx + Math.sin(a) * 22, sy + 7, sz + Math.cos(a) * 22], [sx, sy, sz]], t: 0, dur: 7 };
    } else {
      b.flight = { p: [[sx, sy, sz], [sx + Math.sin(b.heading) * 4, top, sz + Math.cos(b.heading) * 4], [to.x, top, to.z], [to.x, to.y, to.z]], t: 0, dur: Math.max(2, d / 9 + 1) };
    }
    b.mode = 'fly';
  }
  function bez(f, t, out) {
    const [a, b, c, d] = f.p, u = 1 - t;
    for (let k = 0; k < 3; k++) out[k] = u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
    return out;
  }
  const bp = [0, 0, 0], bq = [0, 0, 0];

  function stepFlight(b, dt) {
    const f = b.flight;
    f.t = Math.min(1, f.t + dt / f.dur);
    bez(f, f.t, bp); bez(f, Math.min(1, f.t + 0.02), bq);
    const dx = bq[0] - bp[0], dy = bq[1] - bp[1], dz = bq[2] - bp[2], h = Math.hypot(dx, dz);
    if (h > 1e-4) b.heading = lerpA(b.heading, Math.atan2(dx, dz), Math.min(1, dt * 8));
    b.pitch = Math.atan2(dy, h + 1e-4) * 0.8;
    b.x = bp[0]; b.y = bp[1]; b.z = bp[2];
    b.fold = f.t > 0.85 ? (f.t - 0.85) / 0.15 : 0;
    b.amp = f.t > 0.75 ? 0.5 : 1; b.rate = 11;
    return f.t >= 1;
  }

  function update(dt, player, vehicles) {
    uTime.value += dt;
    dt = Math.min(dt, 0.05);
    // flocks follow their loop; each bird trails by `lag` metres with a slow wobble
    for (const f of flocks) {
      if (Math.hypot(f.cx - player.x, f.cz - player.z) > UPDATE) continue;
      f.s += f.speed * dt;
      for (const b of f.members) {
        pathAt(f, f.s - b.lag, tmp);
        b.wob += dt * 0.6;
        const ox = b.ox + Math.sin(b.wob) * 1.5, oy = b.oy + Math.sin(b.wob * 1.3) * 0.8;
        b.x = tmp.x + tmp.tz * ox; b.z = tmp.z - tmp.tx * ox; b.y = tmp.y + oy;
        const h = Math.atan2(tmp.tx, tmp.tz);
        const turn = Math.atan2(Math.sin(h - b.heading), Math.cos(h - b.heading));
        b.heading = lerpA(b.heading, h, Math.min(1, dt * 4));
        b.bank = b.bank + (-turn * 6 - b.bank) * Math.min(1, dt * 3);
        b.pitch = 0;
        // flap, then glide for a moment now and then
        b.amp = Math.sin(uTime.value * 0.4 + b.phase) > 0.75 ? 0.08 : 0.85;
      }
    }
    // crows: watch for the player, hop to another perch
    for (const b of birds) {
      if (b.kind !== 'crow') continue;
      if (b.mode === 'perch') {
        b.fold = 1; b.amp = 0;
        b.peckT -= dt;
        if (b.peckT < 0) { b.peckT = 2 + Math.random() * 6; b.look = b.home + (Math.random() - 0.5) * 1.4; }
        if (b.look !== undefined) b.heading = lerpA(b.heading, b.look, Math.min(1, dt * 3));
        const d = Math.hypot(b.x - player.x, b.z - player.z, (b.y - (player.y ?? ground) - 1.2) * 0.6);
        b.calm = Math.max(0, (b.calm || 0) - dt);
        if (d < 9 && b.calm <= 0) {
          const free = perches.filter((p) => !p.bird && Math.hypot(p.x - b.x, p.z - b.z) > 20 && Math.hypot(p.x - b.x, p.z - b.z) < 250);
          const to = free.length ? free[Math.floor(Math.random() * free.length)] : b.perch;
          b.perch.bird = null; to.bird = b; b.perch = to;
          flyTo(b, to);
          b.calm = 4;
        }
      } else if (b.mode === 'fly') {
        if (stepFlight(b, dt)) { b.mode = 'perch'; b.home = b.perch.heading; b.look = b.home; b.pitch = 0; }
      }
    }
    // ground pigeons: peck and shuffle; scatter up and circle while anything is close
    for (const g of groups) {
      if (Math.hypot(g.x - player.x, g.z - player.z) > UPDATE) continue;
      let threat = Math.hypot(g.x - player.x, g.z - player.z) < (g.mode === 'ground' ? 5 : 10);
      if (!threat && vehicles) for (const v of vehicles) { if (Math.abs(v.x - g.x) < 6 && Math.abs(v.z - g.z) < 6 && Math.hypot(v.x - g.x, v.z - g.z) < (g.mode === 'ground' ? 4.5 : 8)) { threat = true; break; } }
      if (g.mode === 'ground' && threat) {
        g.mode = 'air'; g.t = 0;
        for (const b of g.members) { b.mode = 'air'; b.ang = Math.atan2(b.x - g.x, b.z - g.z); }
      } else if (g.mode === 'air') {
        g.t += dt;
        if (!threat && g.t > 8) { g.mode = 'landing'; g.t = 0; }
      } else if (g.mode === 'landing') {
        g.t += dt;
        if (threat) { g.mode = 'air'; g.t = 0; }
        else if (g.t > 3) { g.mode = 'ground'; for (const b of g.members) b.mode = 'ground'; }
      }
      for (const b of g.members) {
        if (b.mode === 'ground' && g.mode === 'ground') {
          // peck: head down and up in quick bobs; now and then a few steps
          b.peckT -= dt;
          if (b.peckT < 0) b.peckT = 0.5 + Math.random() * 1.6;
          b.peck = b.peckT < 0.35 ? Math.sin((b.peckT / 0.35) * Math.PI) : 0;
          b.walkT -= dt;
          if (b.walkT < 0) {
            b.walkT = 1 + Math.random() * 3;
            const a = Math.random() * 6.28, nx = b.x + Math.sin(a) * 0.5, nz = b.z + Math.cos(a) * 0.5;
            if (Math.hypot(nx - g.x, nz - g.z) < 3 && !blocked(nx, nz, 0.15)) { b.tx = nx; b.tz = nz; b.heading = a; }
          }
          if (b.tx !== undefined) {
            const dx = b.tx - b.x, dz = b.tz - b.z, d = Math.hypot(dx, dz);
            if (d < 0.02) b.tx = undefined; else { const s = Math.min(d, dt * 0.6); b.x += dx / d * s; b.z += dz / d * s; }
          }
          b.y = ground; b.fold = 1; b.amp = 0; b.pitch = 0; b.bank = 0;
        } else {
          // circling above the spot; landing glides back down to each bird's own place
          b.peck = 0;
          b.ang += dt * (9 / g.circleR) * g.spin;
          const r = g.circleR + Math.sin(b.phase) * 2, up = g.alt + Math.sin(b.phase * 2) * 1.5;
          let tx = g.x + Math.sin(b.ang) * r, tz = g.z + Math.cos(b.ang) * r, ty = ground + up;
          if (g.mode === 'landing') { const k = Math.min(1, g.t / 3); tx += (b.hx - tx) * k; tz += (b.hz - tz) * k; ty += (ground - ty) * k * k; }
          const k = Math.min(1, dt * (g.mode === 'air' && g.t < 1 ? 3 : 2));
          const dx = tx - b.x, dz = tz - b.z;
          b.x += dx * k; b.z += dz * k; b.y += (ty - b.y) * k;
          if (Math.hypot(dx, dz) > 0.05) b.heading = lerpA(b.heading, Math.atan2(dx, dz), Math.min(1, dt * 6));
          b.bank = -g.spin * 0.45 * (g.mode === 'landing' ? 1 - g.t / 3 : 1);
          b.pitch = g.mode === 'air' && g.t < 1 ? -0.5 : 0;
          b.fold = g.mode === 'landing' ? Math.max(0, g.t / 3 - 0.6) * 2.5 : 0;
          b.amp = 0.9; b.rate = 12;
          if (g.mode === 'landing' && g.t > 2.9) { b.x = b.hx; b.z = b.hz; }
        }
      }
    }
  }

  // ---------------------------------------------------------------- draw
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 0.6);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p3 = new THREE.Vector3(), s3 = new THREE.Vector3(), col = new THREE.Color();
  let visible = 0;
  function draw(camera) {
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    let n = 0;
    for (const b of birds) {
      const sitting = b.mode === 'perch' || (b.mode === 'ground' && b.group.mode === 'ground');
      if (Math.hypot(b.x - camera.position.x, b.z - camera.position.z) > (sitting ? SIT_DRAW : FLY_DRAW)) continue;
      sphere.center.set(b.x, b.y, b.z);
      if (!frustum.intersectsSphere(sphere)) continue;
      e.set(-b.pitch, b.heading, b.bank);
      q.setFromEuler(e);
      // sitting birds rest on their feet: lift the body by its lower half
      m4.compose(p3.set(b.x, b.y + (sitting ? 0.13 * b.scale : 0), b.z), q, s3.setScalar(b.scale));
      mesh.setMatrixAt(n, m4);
      mesh.setColorAt(n, col.setRGB(b.color[0], b.color[1], b.color[2]));
      // w: 0..1 wing fold; >= 2 means folded + peck amount (w - 2)
      iBird.setXYZW(n, b.phase, b.rate || 10, b.amp, b.peck > 0.001 ? 2 + b.peck : b.fold);
      n++;
    }
    visible = n;
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    iBird.needsUpdate = true;
  }

  return {
    mesh, birds, flocks, perches, groups, update, draw,
    get visible() { return visible; },
    counts: () => ({ flock: birds.filter((b) => b.flock).length, crows: birds.filter((b) => b.kind === 'crow').length, ground: groups.reduce((s, g) => s + g.members.length, 0), perches: perches.length }),
  };
}
