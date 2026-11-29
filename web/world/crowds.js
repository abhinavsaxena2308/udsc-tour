// Shop and canteen crowds: people standing at food and shop POIs, so the `canteen` and
// `market` crowd audio (audio/ambiances.js) has someone visible behind it. They do not walk.
//
// Per POI: find the free ground in front of it (OSM puts most shop nodes inside or against
// the building), then stand 3-8 people (food) or 2-4 (shops) in a loose cluster there.
// Most face the shop counter; the rest stand in pairs / threes facing each other.
// Idle animation only, each with its own phase; now and then someone shifts and turns a little.
// Drawn on the same crowd mesh as the pedestrians.

import { makeLook } from './pedestrians.js';
import { frameRow } from './crowdmesh.js';
import { DRIVABLE } from './roadgraph.js';

// same sets the ambience uses for its canteen / market zones, plus the shop kinds in scene.json
const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'ice_cream', 'bar', 'pub', 'food_court', 'coffee']);
const SHOP = new Set(['convenience', 'clothes', 'pharmacy', 'copyshop', 'hairdresser', 'cosmetics', 'hardware',
  'department_store', 'optician', 'appliance', 'beauty', 'bakery', 'supermarket', 'mobile_phone', 'stationery']);
const DRAW = 90;          // standing people are drawn closer than walkers
const SPACING = 0.75;     // minimum distance between two people
const RADIUS = 0.3;

/**
 * @param {object} o
 * @param {object} o.scene     scene.json
 * @param {object} o.crowd     createCrowdMesh() result
 * @param {(x:number,z:number,r:number,trunks?:boolean)=>boolean} o.blocked
 * @param {number} o.ground
 * @param {()=>number} o.rand
 */
export function createShopCrowds({ scene: S, crowd, blocked, ground, rand }) {
  const people = [];
  const placed = [];          // [x, z] of everyone, for spacing
  let spots = 0;
  // traffic lanes stay clear: traffic does not stop for people who stand still
  const CELL = 20, segs = new Map();
  for (const r of S.roads) {
    if (!DRIVABLE.has(r.kind)) continue;
    for (let k = 1; k < r.pts.length; k++) {
      const a = [r.pts[k - 1][0], -r.pts[k - 1][1]], b = [r.pts[k][0], -r.pts[k][1]];
      for (let i = Math.floor((Math.min(a[0], b[0]) - 10) / CELL); i <= Math.floor((Math.max(a[0], b[0]) + 10) / CELL); i++)
        for (let j = Math.floor((Math.min(a[1], b[1]) - 10) / CELL); j <= Math.floor((Math.max(a[1], b[1]) + 10) / CELL); j++) {
          const key = i * 100003 + j;
          if (!segs.has(key)) segs.set(key, []);
          segs.get(key).push([a, b, r.w]);
        }
    }
  }
  const onRoad = (x, z) => {
    for (const [a, b, w] of segs.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)) || []) {
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      // narrow market lanes: the strip in front of the shops is fine, clear of the traffic
      // lane (lane offset + half a car + a gap); wider roads: off the carriageway entirely
      const clear = w <= 8 ? Math.min(2.2, w * 0.25) + 1.3 : w / 2 + 0.4;
      if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < clear) return true;
    }
    return false;
  };
  const free = (x, z) => !blocked(x, z, RADIUS + 0.05) && !onRoad(x, z) && !placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < SPACING);
  // where shops crowd together (Satya Niketan has ~40 within a few hundred metres) each one
  // gets fewer people, or the lanes fill wall to wall
  const shopPts = S.pois.filter((p) => FOOD.has(p.kind) || SHOP.has(p.kind));

  for (const p of S.pois) {
    const food = FOOD.has(p.kind), shop = SHOP.has(p.kind);
    if (!food && !shop) continue;
    const px = p.x, pz = -p.y;
    // nearest open ground (needs room for a group), searching outward from the POI
    let fx = null, fz = null;
    for (let d = 0; d <= 18 && fx === null; d += 1.5)
      for (let a = 0; a < 12; a++) {
        const t = (a / 12) * Math.PI * 2 + d;
        const x = px + Math.cos(t) * d, z = pz + Math.sin(t) * d;
        if (!blocked(x, z, 0.9) && !onRoad(x, z)) { fx = x; fz = z; break; }
      }
    if (fx === null) continue;
    // the "counter": where the POI is, or 3 m back toward the building if it stands in the open
    let cx = px, cz = pz;
    if (Math.hypot(fx - px, fz - pz) < 0.5) {
      // POI in the open: face a nearby wall if there is one, else the POI point itself
      for (let a = 0; a < 16; a++) {
        const t = (a / 16) * Math.PI * 2, x = px + Math.cos(t) * 4, z = pz + Math.sin(t) * 4;
        if (blocked(x, z, 0.2)) { cx = x; cz = z; break; }
      }
    }
    // away-from-counter direction and its side
    let ux = fx - cx, uz = fz - cz;
    const ul = Math.hypot(ux, uz) || 1;
    ux /= ul; uz /= ul;
    const sx = -uz, sz = ux;
    let neighbours = 0;
    for (const q of shopPts) if (Math.hypot(q.x - p.x, q.y - p.y) < 35) neighbours++;
    const thin = Math.min(1, Math.max(0.35, 3 / neighbours));
    const n = Math.max(1, Math.round((food ? 3 + Math.floor(rand() * 6) : 2 + Math.floor(rand() * 3)) * thin));
    const group = [];
    for (let k = 0, tries = 0; k < n && tries < 40; tries++) {
      const along = (rand() - 0.5) * (2 + n * 0.5), back = rand() * (1 + n * 0.25);
      const x = fx + sx * along + ux * back, z = fz + sz * along + uz * back;
      if (!free(x, z)) continue;
      placed.push([x, z]);
      const person = {
        x, z, heading: Math.atan2(cx - x, cz - z) + (rand() - 0.5) * 0.6,
        look: makeLook(rand, 0.35), idleT: rand() * 10, rate: 0.8 + rand() * 0.4, turnT: 3 + rand() * 12, turnTo: null,
      };
      group.push(person);
      k++;
    }
    // ~40 % talk to each other instead of facing the counter: pair up neighbours
    for (let k = 0; k + 1 < group.length; k += 2) {
      if (rand() > 0.4) continue;
      const a = group[k], b = group[k + 1];
      if (Math.hypot(a.x - b.x, a.z - b.z) > 2.2) continue;
      a.heading = Math.atan2(b.x - a.x, b.z - a.z);
      b.heading = Math.atan2(a.x - b.x, a.z - b.z);
    }
    for (const g of group) g.home = g.heading;
    if (group.length) spots++;
    people.push(...group);
  }

  const clip = crowd.clips.Idle;
  let visible = 0;
  /** queue the visible people on the crowd mesh (between crowd.begin / end) */
  function update(dt) {
    visible = 0;
    for (const a of people) {
      a.idleT += dt * a.rate;
      // shift weight and glance around now and then, always settling back
      if ((a.turnT -= dt) <= 0) { a.turnT = 4 + Math.random() * 12; a.turnTo = a.home + (Math.random() - 0.5) * 0.9; }
      if (a.turnTo !== null) {
        const d = Math.atan2(Math.sin(a.turnTo - a.heading), Math.cos(a.turnTo - a.heading));
        a.heading += d * Math.min(1, dt * 2);
        if (Math.abs(d) < 0.01) a.turnTo = Math.random() < 0.5 ? a.home : null;
      }
      if (crowd.push(a.x, ground, a.z, a.heading, a.look.scale, frameRow(clip, a.idleT), 0, 0, a.look, DRAW)) visible++;
    }
  }

  return {
    people, update,
    get spots() { return spots; },
    get visible() { return visible; },
  };
}
