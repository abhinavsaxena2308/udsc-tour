// Pedestrians: students walking footpaths and pavements, rendered by the batched skinned
// crowd (crowdmesh.js) in one draw call.
//
// Walkable graph: footway / path / pedestrian / steps / track ways, plus every drivable road
// as a pavement (walkers keep w/2 + ~1 m off its centreline). One-way flags are ignored.
// Behaviour per agent:
//   - pick a destination POI (food, metro, colleges weighted up) and random-walk the graph
//     with a bias toward it; on arrival stand for a while (idle), then pick another
//   - walk 1.1-1.6 m/s, a few run; ~30 % walk in pairs / threes abreast, and a few groups
//     stand and talk facing each other
//   - steer away from other people and the player within 1.2 m, and never into blocked()
//     (buildings, map edge, tree trunks)
// Same bubble idea as traffic: everyone is kept within ~250 m of the player by moving far
// agents to spots out of sight.

import { buildRoadGraph, pointOnEdge, endNode, exits, DRIVABLE } from './roadgraph.js';
import { FLAG, frameRow } from './crowdmesh.js';
import * as THREE from 'three';

const WALKABLE = new Set([...DRIVABLE, 'footway', 'path', 'pedestrian', 'steps', 'track']);
const SIM_RADIUS = 165;        // agents beyond this are recycled closer (out of sight)
const DRAW_RADIUS = 120;       // crowdmesh.js draws people up to this distance
const SPAWN_MIN = 35, SPAWN_MAX = 150;
const RADIUS = 0.3;            // body radius for collision
const PERSONAL = 1.2;          // separation distance
// m/s at which the Walk / Run clips play at 1x (Mixamo clips, measured from the planted foot;
// the old Soldier clips were 1.7 / 4.2)
const WALK_REF = 1.5;
const RUN_REF = 4.1;

// where people go, and how much they gather there (follows the audio zones: food / metro high,
// colleges medium)
const POI_WEIGHT = {
  restaurant: 3, cafe: 3, fast_food: 3, ice_cream: 2.5, coffee: 3, subway_entrance: 3.5, bus_stop: 2.5,
  college: 1.8, building: 1.2, school: 1.2, educational_institution: 1.5, convenience: 1.8, pharmacy: 1.2,
  copyshop: 1.5, bank: 1.2, park: 1.5, pitch: 0.8, post_office: 1, hairdresser: 1, clothes: 1.2,
};

// clothes for a Delhi campus: lots of white, light blue, maroon, mustard and kurta colours
const TOPS = [0xf2f0ea, 0xbcd3ea, 0x7a2430, 0xd9a62b, 0x1f2f55, 0x1b1b1d, 0x5d6b3a, 0xe3a8b8, 0x2d7d7a, 0x8b8f94,
  0xe6d8b8, 0xc8582a, 0xf0e2c0, 0x6f3b8f, 0x3b6fb3, 0xa9c79a];
const BOTTOMS = [0x2a4a7b, 0x203556, 0x3a5f8f, 0x1c1c1f, 0xb59d73, 0x5b5f66, 0xece6d8, 0x4a3426, 0x6a7f9a];
const SHOES = [0xeeeeee, 0x1e1e1e, 0x5a3b26, 0x7d7f84, 0xd9d2c3];
const BAGS = [0x1f4e8c, 0x1b1b1d, 0x7a2430, 0x3d5a3a, 0x8b5a2b, 0x555b66, 0xc9b28a, 0x2d7d7a];
// kurtas on campus: whites and pastels, and the deep colours of everyday cotton prints
const KURTAS = [0xf3efe6, 0xe9d9c0, 0xc7dbe8, 0xf2c6cf, 0x8a1c2b, 0xc7902a, 0x1f6f6a, 0x3a3f8f, 0x6b2d5c, 0xb5462e, 0x557a3c, 0xe8e1a8];
const MENS_KURTAS = [0xf3efe6, 0xe9d9c0, 0xc7dbe8, 0xb9a98a, 0x1f2f55, 0x8b8f94];
const DUPATTAS = [0xd92e5b, 0xf0b62e, 0xc8263a, 0x2a9d8f, 0xe56b1f, 0x7b2d8e, 0xf4f1e8, 0x3f7fd0, 0x9cc54a];
// leggings / salwar under a kurta
const SALWARS = [0xf3efe6, 0x1c1c1f, 0xe9d9c0, 0x2a2f4f, 0x7a2430, 0xc8b8d8];
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

/** A random person: clothes, skin tone, hair, bag, height. Shared with the shop crowds. */
export function makeLook(rand, bagChance = 0.62) {
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const longHair = rand() < 0.42;
  // Indian campus dress: many women in a kurta, most of them with a dupatta; some men in one
  const kurta = longHair ? rand() < 0.55 : rand() < 0.14;
  const dupatta = kurta && longHair && rand() < 0.7;
  const r = rand() / bagChance;
  // a dupatta and a backpack fight for the same back: those carry a sling or nothing
  let bagFlag = r < 0.73 ? FLAG.BACKPACK : r < 1 ? FLAG.SLING : 0;
  if (dupatta && bagFlag === FLAG.BACKPACK) bagFlag = rand() < 0.6 ? FLAG.SLING : 0;
  const flags = (longHair ? FLAG.LONG_HAIR : 0) | bagFlag | (kurta ? FLAG.KURTA : 0) | (dupatta ? FLAG.DUPATTA : 0);
  const bag = new THREE.Color(pick(BAGS)).convertLinearToSRGB();
  return {
    flags,
    top: lin(kurta ? pick(longHair ? KURTAS : MENS_KURTAS) : pick(TOPS)),
    bottom: lin(kurta && longHair ? pick(SALWARS) : pick(BOTTOMS)),
    shoes: lin(pick(SHOES)),
    dupatta: dupatta ? lin(pick(DUPATTAS)) : null,
    // skin multiplier on the avatar's pale texture: wheatish to dark brown, mostly in between
    skin: 0.5 + Math.pow(rand(), 1.3) * 0.55,
    hair: 0.7 + rand() * 1.3,
    bag: Math.round(bag.r * 255) * 65536 + Math.round(bag.g * 255) * 256 + Math.round(bag.b * 255),
    scale: longHair ? 0.92 + rand() * 0.08 : 0.95 + rand() * 0.12,
    // build: slim to broad, a little wider spread for men
    build: longHair ? 0.92 + rand() * 0.14 : 0.92 + rand() * 0.2,
  };
}

/**
 * @param {object} o
 * @param {object} o.scene     scene.json
 * @param {object} o.crowd     createCrowdMesh() result
 * @param {(x:number,z:number,r:number,trunks?:boolean)=>boolean} o.blocked
 * @param {number} o.ground    walking height
 * @param {()=>number} o.rand
 * @param {number} o.count     agents
 * @param {{x:number,z:number}[]} [o.statics]  people standing still (shop crowds): walked around
 */
export function createPedestrians({ scene: S, crowd, blocked, ground, rand, count, statics = [] }) {
  // parks and plazas often have no mapped paths inside (Jheel Park has none within 150 m),
  // so their outlines, pulled 2 m inward, become walking loops too
  const loops = S.areas.filter((a) => a.kind === 'park' || a.kind === 'plaza' || a.kind === 'pedestrian').map((a) => {
    let cx = 0, cy = 0;
    for (const [x, y] of a.pts) { cx += x; cy += y; }
    cx /= a.pts.length; cy /= a.pts.length;
    const pts = a.pts.map(([x, y]) => { const d = Math.hypot(x - cx, y - cy) || 1, k = Math.max(0, d - 2) / d; return [cx + (x - cx) * k, cy + (y - cy) * k]; });
    if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) > 0.5) pts.push(pts[0]);
    return { kind: 'footway', w: 2, pts };
  });
  const graph = buildRoadGraph([...S.roads, ...loops], WALKABLE);
  for (const e of graph.edges) { e.fwd = e.back = true; e.walkway = !DRIVABLE.has(e.kind); }
  const pt = { x: 0, z: 0, tx: 0, tz: 0 };

  // ---------------------------------------------------------------- destinations and density
  const dests = [];
  for (const p of S.pois) {
    const w = POI_WEIGHT[p.kind];
    if (w) dests.push({ x: p.x, z: -p.y, w, kind: p.kind });
  }
  for (const e of graph.edges) {
    pointOnEdge(e, e.len / 2, 1, pt);
    let f = 1;
    for (const d of dests) { const dd = Math.hypot(d.x - pt.x, d.z - pt.z); if (dd < 70) f += d.w * (1 - dd / 70) * 0.6; }
    if (e.walkway) f *= 1.6;
    if (e.kind === 'trunk' || e.kind === 'primary' || e.kind === 'trunk_link') f *= 0.6;
    e.density = Math.min(3.5, f);   // capped so the market does not draw every walker in
  }


  // ---------------------------------------------------------------- agents
  const agents = [];
  const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

  for (const e of graph.edges) { pointOnEdge(e, e.len / 2, 1, pt); e.mx = pt.x; e.mz = pt.z; }
  function weightedEdge(near, minD, maxD, view) {
    // candidates: edges that reach into the ring, weighted by length x density
    const cand = [], cum = [];
    let total = 0;
    for (const e of graph.edges) {
      if (near) {
        const d = Math.hypot(e.mx - near.x, e.mz - near.z);
        if (d - e.len / 2 > maxD || d + e.len / 2 < minD) continue;
      }
      total += e.len * e.density; cand.push(e); cum.push(total);
    }
    if (!cand.length) return null;
    for (let tries = 0; tries < 60; tries++) {
      const r = rand() * total;
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
      const e = cand[lo];
      const s = Math.min(e.len, 1 + rand() * Math.max(0, e.len - 2));
      pointOnEdge(e, s, 1, pt);
      if (near) {
        const d = Math.hypot(pt.x - near.x, pt.z - near.z);
        if (d < minD || d > maxD) continue;
        // out of sight: behind the camera, or beyond drawing distance
        if (view && d < DRAW_RADIUS + 10 && ((pt.x - near.x) * view.x + (pt.z - near.z) * view.z) / d > -0.25) continue;
      }
      return { e, s };
    }
    return null;
  }

  /** choose the lateral offset for walking edge e: pavement either side, or near a footway's middle */
  function chooseOffset(a, e) {
    const opts = e.walkway
      ? [a.side * rand() * Math.min(0.6, e.w * 0.25), -a.side * 0.3, 0]
      : [a.side * (e.w / 2 + 0.8 + a.lane), -a.side * (e.w / 2 + 0.8 + a.lane), a.side * (e.w / 2 + 0.3), -a.side * (e.w / 2 + 0.3)];
    for (const off of opts) {
      let ok = true;
      for (const f of [0.2, 0.5, 0.8]) {
        pointOnEdge(e, e.len * f, a.dir, pt);
        if (blocked(pt.x + pt.tz * off, pt.z - pt.tx * off, RADIUS + 0.1)) { ok = false; break; }
      }
      if (ok) return off;
    }
    return e.walkway ? 0 : a.side * (e.w / 2 + 0.3);
  }

  function enterEdge(a, e, dir, s = 0) {
    a.edge = e; a.dir = dir; a.s = s;
    a.off = chooseOffset(a, e);
  }

  function pickDest(a) {
    for (let tries = 0; tries < 20; tries++) {
      const d = dests[Math.floor(rand() * dests.length)];
      const dist = Math.hypot(d.x - a.x, d.z - a.z);
      if (dist > 30 && dist < 220 && rand() * 3.5 < d.w) { a.dest = d; return; }
    }
    a.dest = null;
  }

  function placeAgent(a, spot) {
    const dir = rand() < 0.5 ? 1 : -1;
    enterEdge(a, spot.e, dir, dir > 0 ? spot.s : spot.e.len - spot.s);
    // the spot itself must be free: slide along the edge and try the other side if not
    for (let k = 0; k < 8; k++) {
      if (k) { a.s = Math.min(a.edge.len, Math.max(0, a.s + (k % 2 ? 3 : -3) * k)); if (k === 4) a.off = -a.off; }
      pointOnEdge(a.edge, a.s, a.dir, pt);
      a.x = pt.x + pt.tz * a.off; a.z = pt.z - pt.tx * a.off;
      if (!blocked(a.x, a.z, RADIUS)) break;
    }
    a.heading = Math.atan2(pt.tx, pt.tz);
    a.stuck = 0; a.mode = 'walk'; a.wait = 0;
    pickDest(a);
  }

  function newAgent(look) {
    const a = {
      x: 0, z: 0, heading: 0, speed: 0, edge: null, dir: 1, s: 0, off: 0,
      side: rand() < 0.5 ? 1 : -1, lane: rand() * 0.6,
      base: 1.1 + rand() * 0.5, run: false, mode: 'walk', wait: 0, stuck: 0,
      dest: null, leader: null, slot: 0, chat: null,
      look: look || makeLook(rand), animT: rand() * 10, idleT: rand() * 10, wIdle: 0,
    };
    agents.push(a);
    return a;
  }

  // standing groups talk in a ring; walking groups follow a leader, abreast
  function makeGroup(spot, size, standing) {
    const lead = newAgent();
    placeAgent(lead, spot);
    const members = [lead];
    for (let k = 1; k < size; k++) {
      const m = newAgent();
      m.leader = lead; m.slot = k % 2 ? k : -k; m.base = lead.base;
      m.x = lead.x + Math.cos(lead.heading) * 0.7 * m.slot; m.z = lead.z - Math.sin(lead.heading) * 0.7 * m.slot;
      if (blocked(m.x, m.z, RADIUS)) { m.x = lead.x; m.z = lead.z; }
      m.heading = lead.heading; m.edge = lead.edge;
      members.push(m);
    }
    if (standing) ring(members, lead);
    return members;
  }

  // a talking ring next to the leader's path, everyone facing the middle; beside a road it
  // stands back from the kerb so nobody chats on the carriageway
  function ring(members, lead) {
    let cx = lead.x, cz = lead.z;
    if (!lead.edge.walkway) {
      pointOnEdge(lead.edge, lead.s, lead.dir, pt);
      const sgn = Math.sign(lead.off) || 1;
      for (const back of [1.6, 2.4, 0.9]) {
        const ox = lead.x + pt.tz * sgn * back, oz = lead.z - pt.tx * sgn * back;
        if (!blocked(ox, oz, 1.1)) { cx = ox; cz = oz; break; }
      }
    }
    const chat = { x: cx, z: cz };
    const turn = rand() * 6.283;
    members.forEach((m, k) => {
      const ang = (k / members.length) * Math.PI * 2 + turn;
      let x = cx + Math.sin(ang) * 0.75, z = cz + Math.cos(ang) * 0.75;
      if (blocked(x, z, RADIUS)) { x = cx; z = cz; }
      m.x = x; m.z = z; m.mode = 'chat'; m.chat = chat; m.speed = 0; m.wIdle = 1;
      m.heading = Math.atan2(cx - x, cz - z);
      m.leader = null;
    });
  }

  function spawnAll(near) {
    agents.length = 0;
    while (agents.length < count) {
      const spot = weightedEdge(near, 0, SPAWN_MAX, null);
      if (!spot) break;
      const r = rand(), left = count - agents.length;
      if (r < 0.08 && left >= 3) makeGroup(spot, 2 + Math.floor(rand() * 2), true);
      else if (r < 0.3 && left >= 2) makeGroup(spot, Math.min(left, 2 + (rand() < 0.3 ? 1 : 0)), false);
      else {
        const a = newAgent();
        placeAgent(a, spot);
        if (rand() < 0.06) { a.run = true; a.base = 3.2 + rand() * 0.8; }
      }
    }
  }

  // ---------------------------------------------------------------- steering
  function nextEdge(a) {
    const node = endNode(a.edge, a.dir);
    const opts = exits(graph, node, a.edge.id);
    if (!opts.length) return { edge: a.edge, dir: -a.dir };   // dead end: turn round
    const n = graph.nodes[node];
    let best = opts[0], bestScore = -Infinity;
    for (const o of opts) {
      const p = o.dir > 0 ? o.edge.pts[1] : o.edge.pts[o.edge.pts.length - 2];
      const dx = p[0] - n.x, dz = p[1] - n.z, l = Math.hypot(dx, dz) || 1;
      let score = rand() * 1.5 + (o.edge.walkway ? 0.3 : 0);
      if (a.dest) {
        const tx = a.dest.x - n.x, tz = a.dest.z - n.z, tl = Math.hypot(tx, tz) || 1;
        score += 1.6 * (dx * tx + dz * tz) / (l * tl);
      }
      if (score > bestScore) { bestScore = score; best = o; }
    }
    return best;
  }

  const nearby = [];
  // 2 m grid over the simulated agents, rebuilt each frame, for the separation query
  const cells = new Map();
  const cellKey = (x, z) => (Math.floor(x / 2) + 4096) * 8192 + Math.floor(z / 2) + 4096;
  function rebuildCells() {
    cells.clear();
    for (const a of nearby) {
      const k = cellKey(a.x, a.z);
      let c = cells.get(k);
      if (!c) cells.set(k, (c = []));
      c.push(a);
    }
  }
  const staticCells = new Map();
  for (const o of statics) {
    const k = cellKey(o.x, o.z);
    if (!staticCells.has(k)) staticCells.set(k, []);
    staticCells.get(k).push(o);
  }
  function* around(a) {
    const cx = Math.floor(a.x / 2), cz = Math.floor(a.z / 2);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const k = (cx + i + 4096) * 8192 + cz + j + 4096;
      const c = cells.get(k), st = staticCells.get(k);
      if (c) yield* c;
      if (st) yield* st;
    }
  }
  function separation(a, player, out) {
    let sx = 0, sz = 0;
    for (const o of around(a)) {
      if (o === a) continue;
      const dx = a.x - o.x, dz = a.z - o.z, d = Math.hypot(dx, dz);
      const r = (o.leader === a || a.leader === o || (a.leader && a.leader === o.leader)) ? 0.55 : PERSONAL;
      if (d > 1e-4 && d < r) { const k = (r - d) / r; sx += dx / d * k; sz += dz / d * k; }
    }
    if (player) {
      const dx = a.x - player.x, dz = a.z - player.z, d = Math.hypot(dx, dz);
      if (d > 1e-4 && d < PERSONAL + 0.3) { const k = (PERSONAL + 0.3 - d) / (PERSONAL + 0.3); sx += dx / d * k * 1.5; sz += dz / d * k * 1.5; }
    }
    out.x = sx; out.z = sz;
    return out;
  }

  const sep = { x: 0, z: 0 };
  function step(a, dt, player) {
    let target = 0, tx = a.x, tz = a.z;
    if (a.mode === 'chat') {
      target = 0;
    } else if (a.leader) {
      const L = a.leader;
      if (L.mode === 'idle' || L.mode === 'chat') { a.mode = 'idle'; target = 0; }
      else {
        a.mode = 'walk';
        // abreast of the leader, on its right (+slot) or left (-slot)
        tx = L.x + Math.cos(L.heading) * 0.7 * a.slot * -1 + Math.sin(L.heading) * 0.2;
        tz = L.z - Math.sin(L.heading) * 0.7 * a.slot * -1 + Math.cos(L.heading) * 0.2;
        const d = Math.hypot(tx - a.x, tz - a.z);
        target = Math.min(L.base * 1.6, L.speed + d * 0.8);
        if (d > 25) { a.leader = null; enterEdge(a, L.edge, L.dir, L.s); }
      }
    } else if (a.mode === 'idle') {
      target = 0;
      if ((a.wait -= dt) <= 0) { a.mode = 'walk'; pickDest(a); }
    } else {
      // walk the graph
      if (a.dest && Math.hypot(a.dest.x - a.x, a.dest.z - a.z) < 20) {
        a.mode = 'idle'; a.wait = 4 + rand() * 12; a.dest = null;
      } else if (!a.run && rand() < dt * 0.015) { a.mode = 'idle'; a.wait = 3 + rand() * 6; }   // stop to check the phone
      const look = 2.2;
      pointOnEdge(a.edge, Math.min(a.edge.len, a.s + look), a.dir, pt);
      tx = pt.x + pt.tz * a.off; tz = pt.z - pt.tx * a.off;
      target = a.mode === 'walk' ? a.base : 0;
    }

    // speed and direction
    a.speed += (target - a.speed) * Math.min(1, dt * 3);
    let vx = 0, vz = 0;
    if (a.speed > 0.05) {
      const dx = tx - a.x, dz = tz - a.z, d = Math.hypot(dx, dz) || 1;
      vx = dx / d * a.speed; vz = dz / d * a.speed;
    }
    separation(a, player, sep);
    vx += sep.x * 1.6; vz += sep.z * 1.6;
    const v = Math.hypot(vx, vz);
    let moved = false;
    if (v > 0.02) {
      // try straight, then turned a little either way, before giving up this frame
      for (const turn of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6]) {
        const c = Math.cos(turn), s = Math.sin(turn);
        const rx = vx * c + vz * s, rz = -vx * s + vz * c;
        const nx = a.x + rx * dt, nz = a.z + rz * dt;
        if (!blocked(nx, nz, RADIUS)) {
          // progress along the edge: motion projected onto its direction
          if (!a.leader && a.mode !== 'chat') {
            pointOnEdge(a.edge, a.s, a.dir, pt);
            a.s += Math.max(0, (rx * pt.tx + rz * pt.tz) * dt);
          }
          a.x = nx; a.z = nz; moved = true;
          if (a.speed > 0.2) a.heading = lerpAngle(a.heading, Math.atan2(rx, rz), Math.min(1, dt * 6));
          break;
        }
      }
    }
    if (a.mode === 'chat' && a.chat) a.heading = lerpAngle(a.heading, Math.atan2(a.chat.x - a.x, a.chat.z - a.z), Math.min(1, dt * 3));
    if (!a.leader && a.mode !== 'chat') {
      while (a.s > a.edge.len) {
        const over = a.s - a.edge.len;
        const n = nextEdge(a);
        enterEdge(a, n.edge, n.dir, over);
      }
      a.stuck = !moved && target > 0.5 ? a.stuck + dt : Math.max(0, a.stuck - dt);
    }

    // animation clocks
    const ref = a.run ? RUN_REF : WALK_REF;
    a.animT += dt * Math.max(0.55, a.speed / ref);
    a.idleT += dt;
    const wantIdle = a.speed < 0.25 ? 1 : 0;
    a.wIdle += (wantIdle - a.wIdle) * Math.min(1, dt * 5);
  }

  // ---------------------------------------------------------------- bubble
  function recycle(player) {
    for (const a of agents) {
      if (a.leader) continue;   // followers move with their leader
      const d = Math.hypot(a.x - player.x, a.z - player.z);
      if (d < SIM_RADIUS && a.stuck < 6) continue;
      const spot = weightedEdge(player, SPAWN_MIN, SPAWN_MAX, player.view);
      if (!spot) return;
      const followers = agents.filter((o) => o.leader === a);
      const chatters = a.chat ? agents.filter((o) => o.chat === a.chat) : null;
      if (chatters) {
        placeAgent(a, spot);   // move the whole ring
        ring(chatters, a);
      } else {
        placeAgent(a, spot);
        for (const f of followers) { f.x = a.x; f.z = a.z; f.heading = a.heading; }
      }
      return;   // one per call keeps it cheap
    }
  }

  // ---------------------------------------------------------------- update + draw
  const clip = crowd.clips;
  let spawned = false, simulated = 0, visible = 0, recycleT = 0;

  /**
   * Simulate, then queue the visible people on the crowd mesh (between crowd.begin / end).
   * @param {number} dt
   * @param {{x:number,z:number,onFoot:boolean,view?:{x:number,z:number}}} player
   */
  function update(dt, player) {
    if (!spawned) { spawnAll(player); spawned = true; }
    dt = Math.min(dt, 0.05);
    if ((recycleT -= dt) <= 0) { recycleT = 0.2; recycle(player); }

    nearby.length = 0;
    for (const a of agents) if (Math.hypot(a.x - player.x, a.z - player.z) < SIM_RADIUS) nearby.push(a);
    simulated = nearby.length;
    rebuildCells();
    const p = player.onFoot ? player : null;
    for (const a of nearby) step(a, dt, p);

    visible = 0;
    for (const a of nearby) {
      const moveClip = a.run ? clip.Run : clip.Walk;
      const rowMove = frameRow(moveClip, a.animT);
      const rowIdle = frameRow(clip.Idle, a.idleT);
      let rowA = rowMove, rowB = rowIdle, w = a.wIdle;
      if (w > 0.995) { rowA = rowIdle; w = 0; } else if (w < 0.005) w = 0;
      if (crowd.push(a.x, ground, a.z, a.heading, a.look.scale, rowA, rowB, w, a.look)) visible++;
    }
  }

  return {
    mesh: crowd.mesh, agents, graph, update,
    get simulated() { return simulated; },
    get visible() { return visible; },
    /** positions of agents near (x, z), for traffic to stop for */
    near(x, z, r) { return nearby.filter((a) => Math.abs(a.x - x) < r && Math.abs(a.z - z) < r); },
  };
}
