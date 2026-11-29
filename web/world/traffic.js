// Ambient traffic: vehicles that follow the road graph, keep LEFT (India), stop behind each
// other, never leave the road and never enter a building. Every vehicle (moving and parked)
// is one BatchedMesh: one draw call, per-instance culling, wheels as their own instances.
//
// The auto-rickshaw is the existing blockout; the car is a temporary blockout until real
// models are sourced (see docs/life/REPORT.md).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildRoadGraph, DRIVABLE, pointOnEdge, endNode, exits, nearestOnGraph } from './roadgraph.js';
import { stepVehicle } from './vehicle.js';
import { patchMaterial, CATEGORY, shared } from '../render/gbuffer.js';

// target speeds (m/s) by road kind
const SPEED = {
  service: 6, living_street: 5, residential: 8, unclassified: 8,
  tertiary: 11, tertiary_link: 9, secondary: 14, secondary_link: 10,
  primary: 14, primary_link: 10, trunk: 16, trunk_link: 10,
};
// radii suit the compressed map (ground distances are half the real ones, see convert.py)
const SIM_RADIUS = 200;             // beyond this, vehicles freeze where they are
const NEAR_TARGET = 26;             // moving vehicles we try to keep within SIM_RADIUS
const RECYCLE_FROM = 320;           // vehicles this far away may be moved closer, out of sight
const RESPAWN_RING = [110, 200];    // where recycled vehicles reappear (behind the camera)
const CAR_COLORS = [[0xf2f2f0, 35], [0xb9bcc0, 25], [0x6b6e73, 10], [0xa31d1d, 10], [0x23468c, 8], [0x16171a, 7], [0xd8c9a8, 5]];

// COLOR_0.a codes: 1 = plain, 0.75 = paint (tinted per instance), 0.5 = light (emissive at dusk)
const PLAIN = 1, PAINT = 0.75, LIGHT = 0.5;
function part(w, h, d, color, x, y, z, code = PLAIN) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, y, z);
  g.deleteAttribute('uv');
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b, code], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(a, 4));
  return g;
}

function autoGeometry() {
  return mergeGeometries([
    part(1.3, 0.55, 2.3, 0x1f8a3b, 0, 0.62, 0),           // green body
    part(1.25, 0.08, 2.2, 0x111111, 0, 0.92, 0),
    part(1.3, 0.1, 2.1, 0xf2c21a, 0, 1.78, -0.1),          // yellow roof
    part(1.25, 0.8, 0.08, 0xf2c21a, 0, 1.36, -1.1),        // back panel
    part(0.06, 0.8, 0.06, 0x222222, -0.6, 1.34, 0.75),
    part(0.06, 0.8, 0.06, 0x222222, 0.6, 1.34, 0.75),
    part(0.7, 0.5, 0.5, 0x1f8a3b, 0, 0.7, 1.3),            // nose
    part(0.5, 0.25, 0.05, 0xfff3b0, 0, 0.9, 1.56, LIGHT),  // headlight
    part(1.0, 0.3, 0.5, 0x3a3a3a, 0, 1.0, -0.6),           // seat
  ]);
}
const AUTO_WHEELS = [[0, 0.28, 1.35], [-0.62, 0.28, -0.8], [0.62, 0.28, -0.8]];

function carGeometry() {   // placeholder hatchback blockout
  return mergeGeometries([
    part(1.62, 0.62, 3.7, 0xffffff, 0, 0.62, 0, PAINT),
    part(1.48, 0.55, 2.05, 0xffffff, 0, 1.2, -0.25, PAINT),
    part(1.5, 0.42, 1.95, 0x1d2630, 0, 1.2, -0.25),        // glass band
    part(1.3, 0.16, 0.04, 0xfff3b0, 0, 0.78, 1.86, LIGHT), // headlights
    part(1.3, 0.14, 0.04, 0xd02020, 0, 0.82, -1.86, LIGHT),// tail lights
    part(1.66, 0.18, 3.74, 0x202224, 0, 0.36, 0),          // bumpers / sills
  ]);
}
const CAR_WHEELS = [[-0.78, 0.31, 1.15], [0.78, 0.31, 1.15], [-0.78, 0.31, -1.15], [0.78, 0.31, -1.15]];

function wheelGeometry() {
  const g = new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12).toNonIndexed();
  g.rotateZ(Math.PI / 2);
  g.deleteAttribute('uv');
  const n = g.attributes.position.count, a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set([0.06, 0.06, 0.065, PLAIN], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(a, 4));
  return g;
}

/**
 * @param {object} p
 * @param {object} p.scene      scene.json
 * @param {THREE.Scene} p.world
 * @param {(x:number,z:number,r:number,trunks?:boolean)=>boolean} p.blocked
 * @param {number} p.ground     road surface height
 * @param {boolean} p.gbuffer
 * @param {{moving:number, parkedCars:number, parkedAutos:number}} p.counts
 * @param {() => number} p.rand  seeded random
 */
export function createTraffic({ scene: S, world, blocked, ground, gbuffer, counts, rand }) {
  const graph = buildRoadGraph(S.roads, DRIVABLE);
  // keep to the largest connected part of the network so nobody gets stranded
  const comp = new Int32Array(graph.nodes.length).fill(-1);
  let best = -1, bestSize = 0;
  for (let i = 0, c = 0; i < graph.nodes.length; i++) {
    if (comp[i] >= 0) continue;
    const st = [i]; let size = 0; comp[i] = c;
    while (st.length) { const n = st.pop(); size++; for (const id of graph.nodes[n].edges) { const e = graph.edges[id]; for (const m of [e.a, e.b]) if (comp[m] < 0) { comp[m] = c; st.push(m); } } }
    if (size > bestSize) { bestSize = size; best = c; }
    c++;
  }
  const mainEdges = graph.edges.filter((e) => comp[e.a] === best);
  const roadEdges = mainEdges.filter((e) => e.len > 15);
  // spawn weight: length x importance, so arterials carry most of the traffic and quiet
  // service lanes see the odd vehicle
  const IMPORTANCE = { trunk: 4, primary: 4, secondary: 3.5, tertiary: 3, residential: 1.4, unclassified: 1.2, living_street: 0.6, service: 0.5 };
  const spawnW = roadEdges.map((e) => e.len * (IMPORTANCE[e.kind] ?? 1));
  const spawnSum = spawnW.reduce((a, b) => a + b, 0);
  function weightedEdge() {
    let r = rand() * spawnSum;
    for (let i = 0; i < roadEdges.length; i++) if ((r -= spawnW[i]) <= 0) return roadEdges[i];
    return roadEdges[roadEdges.length - 1];
  }

  // ---------------------------------------------------------------- mesh
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
  material.name = 'traffic';
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uTrafficNight = shared.uNight;
    sh.vertexShader = 'varying float vCode;\n' + sh.vertexShader.replace('#include <color_vertex>', `
	vColor = vec4( 1.0 );
	vCode = 1.0;
	#ifdef USE_COLOR_ALPHA
		vColor.rgb = color.rgb;
		vCode = color.a;
		#ifdef USE_BATCHING_COLOR
			// only paint (code 0.75) takes the per-vehicle colour
			if ( abs( color.a - 0.75 ) < 0.1 ) vColor.rgb *= getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb;
		#endif
	#endif`);
    sh.fragmentShader = 'varying float vCode;\nuniform float uTrafficNight;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.a = 1.0;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
	if ( vCode < 0.6 ) totalEmissiveRadiance += vColor.rgb * ( 0.15 + 5.0 * uTrafficNight );`);
  };
  material.customProgramCacheKey = () => 'traffic-v1';
  if (gbuffer) patchMaterial(material, CATEGORY.actor, { id: 'batch', idOffset: 50000 });

  const geoms = { auto: autoGeometry(), car: carGeometry(), wheel: wheelGeometry() };
  const total = counts.moving + counts.parkedCars + counts.parkedAutos;
  let verts = 0;
  for (const g of Object.values(geoms)) verts += g.attributes.position.count;
  const mesh = new THREE.BatchedMesh(total * 5 + 8, verts, 0, material);
  mesh.name = 'traffic';
  mesh.sortObjects = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const gid = Object.fromEntries(Object.entries(geoms).map(([k, g]) => [k, mesh.addGeometry(g)]));
  world.add(mesh);

  // ---------------------------------------------------------------- vehicles
  const vehicles = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), wl = new THREE.Matrix4(), spin = new THREE.Matrix4();
  const col = new THREE.Color(), pt = { x: 0, z: 0, tx: 0, tz: 0 };

  function pickCarColor() {
    let r = rand() * 100;
    for (const [c, w] of CAR_COLORS) { if ((r -= w) <= 0) return c; }
    return CAR_COLORS[0][0];
  }

  function makeVehicle(kind, x, z, heading) {
    const v = {
      kind, x, z, heading, speed: 0, maxSpeed: kind === 'car' ? 16 : 12,
      anchor: new THREE.Object3D(),         // for positional audio and debugging
      ai: false, parked: true, route: [], s: 0, lane: 0, stuck: 0, spin: 0, speedFactor: 0.85 + rand() * 0.3,
      bodyId: mesh.addInstance(gid[kind]), wheels: [],
    };
    mesh.setColorAt(v.bodyId, kind === 'car' ? col.set(pickCarColor()) : col.set(0xffffff));
    for (const w of kind === 'car' ? CAR_WHEELS : AUTO_WHEELS) v.wheels.push({ id: mesh.addInstance(gid.wheel), at: w });
    v.anchor.name = `vehicle-${vehicles.length}`;
    world.add(v.anchor);
    vehicles.push(v);
    sync(v);
    return v;
  }

  /** Write a vehicle's transform into the batch (body + spinning wheels). */
  function sync(v) {
    q.setFromAxisAngle(up, v.heading);
    pos.set(v.x, ground, v.z);
    m4.compose(pos, q, one);
    mesh.setMatrixAt(v.bodyId, m4);
    spin.makeRotationX(v.spin);
    for (const w of v.wheels) {
      wl.makeTranslation(w.at[0], w.at[1], w.at[2]).multiply(spin);
      mesh.setMatrixAt(w.id, wl.premultiply(m4));
    }
    v.anchor.position.copy(pos);
    v.anchor.rotation.y = v.heading;
  }

  const laneOffset = (e) => Math.min(2.2, e.w * 0.25);
  /** Lane position `ahead` metres along the route; keeps LEFT of the travel direction. */
  function routePoint(v, ahead, out) {
    let s = v.s + ahead, i = 0;
    while (i < v.route.length - 1 && s > v.route[i].edge.len) { s -= v.route[i].edge.len; i++; }
    const { edge, dir } = v.route[i];
    pointOnEdge(edge, Math.min(s, edge.len), dir, out);
    const off = laneOffset(edge);
    out.x += out.tz * off;   // left normal of (tx, tz) is (tz, -tx)
    out.z -= out.tx * off;
    return out;
  }

  function nextLeg(last) {
    const node = endNode(last.edge, last.dir);
    const options = exits(graph, node, last.edge.id).filter((o) => comp[o.edge.a] === best);
    if (!options.length) {
      // dead end: turn round if this road allows it
      const back = -last.dir;
      if (back > 0 ? last.edge.fwd : last.edge.back) return { edge: last.edge, dir: back };
      return null;
    }
    pointOnEdge(last.edge, last.edge.len, last.dir, pt);
    const tx = pt.tx, tz = pt.tz;
    let sum = 0;
    const ws = options.map((o) => {
      const p = pointOnEdge(o.edge, 0, o.dir, { x: 0, z: 0, tx: 0, tz: 0 });
      const straight = Math.max(0, p.tx * tx + p.tz * tz);
      const w = 0.15 + 3 * straight * straight + (SPEED[o.edge.kind] || 6) / 16;
      sum += w; return w;
    });
    let r = rand() * sum;
    for (let i = 0; i < options.length; i++) if ((r -= ws[i]) <= 0) return options[i];
    return options[options.length - 1];
  }

  function ensureRoute(v) {
    let ahead = -v.s;
    for (const leg of v.route) ahead += leg.edge.len;
    while (ahead < 45) {
      const leg = nextLeg(v.route[v.route.length - 1]);
      if (!leg) break;
      v.route.push(leg);
      ahead += leg.edge.len;
    }
  }

  function placeOnRoad(v, edge, dir, s) {
    v.route = [{ edge, dir }];
    v.s = s;
    routePoint(v, 0, pt);
    v.x = pt.x; v.z = pt.z;
    v.heading = Math.atan2(pt.tx, pt.tz);
    v.speed = 0; v.ai = true; v.parked = false; v.stuck = 0;
    ensureRoute(v);
    sync(v);
  }

  function randomRoadSpot(minDistFrom = null, minDist = 0, maxDist = Infinity, hiddenFrom = null) {
    for (let tries = 0; tries < 60; tries++) {
      const e = weightedEdge();
      const dir = e.fwd && e.back ? (rand() < 0.5 ? 1 : -1) : e.fwd ? 1 : -1;
      const s = 4 + rand() * (e.len - 8);
      pointOnEdge(e, s, dir, pt);
      if (minDistFrom) {
        const d = Math.hypot(pt.x - minDistFrom.x, pt.z - minDistFrom.z);
        if (d < minDist || d > maxDist) continue;
        // never pop a car into view: it must appear behind the camera's view direction
        if (hiddenFrom && ((pt.x - minDistFrom.x) * hiddenFrom.x + (pt.z - minDistFrom.z) * hiddenFrom.z) / d > -0.2) continue;
      }
      if (vehicles.some((o) => !o.parked && Math.hypot(o.x - pt.x, o.z - pt.z) < 12)) continue;
      // the lane itself must be clear: on the compressed map some narrow lanes run right
      // along house walls
      const off = laneOffset(e);
      if (blocked(pt.x + pt.tz * off, pt.z - pt.tx * off, 1.0, false)) continue;
      return { e, dir, s };
    }
    return null;
  }

  // moving traffic
  for (let i = 0; i < counts.moving; i++) {
    const spot = randomRoadSpot();
    if (!spot) break;
    const v = makeVehicle(rand() < 0.58 ? 'auto' : 'car', 0, 0, 0);
    placeOnRoad(v, spot.e, spot.dir, spot.s);
  }

  // parked vehicles: kerbside on residential / service roads, and in parking areas
  const parkedAt = [];
  const freeForParking = (x, z) => !blocked(x, z, 1.4, true) && !parkedAt.some(([px, pz]) => Math.hypot(px - x, pz - z) < 5);
  function parkKerbside(kind) {
    const candidates = mainEdges.filter((e) => (e.kind === 'residential' || e.kind === 'service') && e.len > 20);
    for (let tries = 0; tries < 80; tries++) {
      const e = candidates[Math.floor(rand() * candidates.length)];
      const side = rand() < 0.5 ? 1 : -1;
      pointOnEdge(e, 6 + rand() * (e.len - 12), 1, pt);
      const off = e.w / 2 + 1.1;
      const x = pt.x + pt.tz * off * side, z = pt.z - pt.tx * off * side;
      if (!freeForParking(x, z)) continue;
      parkedAt.push([x, z]);
      return makeVehicle(kind, x, z, Math.atan2(pt.tx, pt.tz) + (side > 0 ? 0 : Math.PI));
    }
    return null;
  }
  const lots = S.areas.filter((a) => a.kind === 'parking').map((a) => a.pts.map(([x, y]) => [x, -y]));
  const inPoly = (x, z, pts) => { let r = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r; } return r; };
  let lotCars = 0;
  for (const lot of lots) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of lot) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let z = z0 + 3; z < z1 - 2 && lotCars < counts.parkedCars / 2; z += 5.5)
      for (let x = x0 + 2; x < x1 - 1 && lotCars < counts.parkedCars / 2; x += 2.8) {
        if (!inPoly(x, z, lot) || rand() < 0.3 || !freeForParking(x, z)) continue;
        parkedAt.push([x, z]);
        makeVehicle('car', x, z, rand() < 0.5 ? 0 : Math.PI);
        lotCars++;
      }
  }
  for (let i = lotCars; i < counts.parkedCars; i++) parkKerbside('car');
  for (let i = 0; i < counts.parkedAutos; i++) parkKerbside('auto');

  // ---------------------------------------------------------------- simulation
  const aiBlocked = (x, z, r) => blocked(x, z, r, false);   // buildings and map edge only
  let simulated = 0;

  function respawnAway(v, player) {
    const spot = randomRoadSpot(player, RESPAWN_RING[0]);
    if (spot) placeOnRoad(v, spot.e, spot.dir, spot.s);
  }

  function aiStep(v, dt, near, player) {
    const L = Math.max(4.5, v.speed * 0.8 + 3);
    routePoint(v, L, pt);
    const desired = Math.atan2(pt.x - v.x, pt.z - v.z);
    const ang = Math.atan2(Math.sin(desired - v.heading), Math.cos(desired - v.heading));
    const steer = Math.max(-1, Math.min(1, ang * 2.2));
    // slow for bends: compare the road direction here with 14 m ahead
    const here = routePoint(v, 0, { x: 0, z: 0, tx: 0, tz: 0 });
    const far = routePoint(v, 14, { x: 0, z: 0, tx: 0, tz: 0 });
    const bend = 1 - Math.max(-1, Math.min(1, here.tx * far.tx + here.tz * far.tz));
    let target = (SPEED[v.route[0].edge.kind] || 6) * v.speedFactor * Math.max(0.35, 1 - bend * 0.9);
    // car following (same lane, ahead) and the player on foot
    const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
    for (const o of near) {
      if (o === v) continue;
      const dx = o.x - v.x, dz = o.z - v.z;
      const along = dx * fx + dz * fz, lateral = Math.abs(dx * fz - dz * fx);
      if (along > 0 && along < 9 && lateral < 1.8) target = along < 3.2 ? 0 : Math.min(target, Math.max(0, o.speed) * 0.9);
    }
    if (player.onFoot) {
      const dx = player.x - v.x, dz = player.z - v.z;
      const along = dx * fx + dz * fz, lateral = Math.abs(dx * fz - dz * fx);
      if (along > 0 && along < 7 && lateral < 1.6) target = 0;
    }
    // pedestrians crossing in front
    if (player.near) for (const o of player.near(v.x, v.z, 8)) {
      const dx = o.x - v.x, dz = o.z - v.z;
      const along = dx * fx + dz * fz, lateral = Math.abs(dx * fz - dz * fx);
      if (along > 0 && along < 6 && lateral < 1.4) target = 0;
    }
    const err = target - v.speed;
    const input = { throttle: err > 0 ? Math.min(1, err * 0.5) : 0, steer, brake: err < -1 ? Math.min(1, -err / 4) : 0 };
    const bounced = stepVehicle(v, input, dt, aiBlocked);
    // progress along the route: project the motion onto the road direction
    v.s += Math.max(0, v.speed * dt * (Math.sin(v.heading) * here.tx + Math.cos(v.heading) * here.tz));
    while (v.route.length > 1 && v.s > v.route[0].edge.len) { v.s -= v.route[0].edge.len; v.route.shift(); }
    ensureRoute(v);
    // wedged against something for a while: quietly start again somewhere out of sight
    v.stuck = bounced || (target > 2 && v.speed < 0.3) ? v.stuck + dt : 0;
    if (v.stuck > 4) respawnAway(v, player);
    v.spin += v.speed * dt / 0.3;
    sync(v);
  }

  // traffic bubble: the network is ~48 km, so 80 vehicles would be spread thin. Vehicles that
  // are far away are moved, a few at a time, to roads 110-200 m from the player behind the
  // camera, keeping about NEAR_TARGET of them around without simulating the whole city.
  let recycleT = 0;
  function recycle(player, near) {
    let need = NEAR_TARGET - near.filter((v) => v.ai).length;
    if (need <= 0) return;
    for (const v of vehicles) {
      if (need <= 0) break;
      if (!v.ai || Math.hypot(v.x - player.x, v.z - player.z) < RECYCLE_FROM) continue;
      const spot = randomRoadSpot(player, RESPAWN_RING[0], RESPAWN_RING[1], player.view);
      if (!spot) return;
      placeOnRoad(v, spot.e, spot.dir, spot.s);
      need--;
    }
  }

  /**
   * @param {number} dt
   * @param {{x:number, z:number, onFoot:boolean, view?:{x:number,z:number}}} player  view = camera forward (xz)
   */
  function update(dt, player) {
    const near = [];
    for (const v of vehicles) if (Math.hypot(v.x - player.x, v.z - player.z) < SIM_RADIUS) near.push(v);
    if ((recycleT -= dt) <= 0) { recycleT = 0.5; recycle(player, near); }
    simulated = 0;
    for (const v of near) {
      if (!v.ai) continue;
      aiStep(v, Math.min(dt, 0.05), near, player);
      simulated++;
    }
  }

  return {
    mesh, vehicles, graph, update, sync,
    get simulated() { return simulated; },
    get moving() { return vehicles.filter((v) => v.ai).length; },
    /** nearest auto-rickshaw the player may drive */
    nearestEnterable(x, z, maxDist) {
      let bestV = null, bd = maxDist;
      for (const v of vehicles) { if (v.kind !== 'auto') continue; const d = Math.hypot(v.x - x, v.z - z); if (d < bd) { bd = d; bestV = v; } }
      return bestV;
    },
    take(v) { v.ai = false; v.parked = false; },
    /** hand a vehicle back after the player leaves it: rejoin traffic if on a road, else stay parked */
    release(v) {
      v.speed = 0;
      const hit = nearestOnGraph({ edges: mainEdges }, v.x, v.z, 6);
      if (!hit) { v.parked = true; v.ai = false; sync(v); return; }
      const dot = Math.sin(v.heading) * hit.tx + Math.cos(v.heading) * hit.tz;
      const dir = dot >= 0 ? (hit.edge.fwd ? 1 : -1) : (hit.edge.back ? -1 : 1);
      placeOnRoad(v, hit.edge, dir, dir > 0 ? hit.s : hit.edge.len - hit.s);
    },
  };
}
