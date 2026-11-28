# Ambient life (life.txt) — progress

Order from the brief: 1 traffic → 2 pedestrians → 3 shop crowds → 4 birds → 5 animals.
**Done so far: item 1 (traffic), with placeholder car models.** Items 2–5 are not started.

## Item 1 — Traffic

### What shipped

| Piece | Where |
|---|---|
| `oneway` kept on roads (OSM `oneway=yes/-1`, roundabouts) | `tools/convert.py` → `scene.json` (only the `roads` key changed; verified identical apart from the new flag) |
| Road graph: nodes at shared vertices, polyline edges with cumulative length, allowed directions | `web/world/roadgraph.js` (shared with pedestrians later) |
| Shared vehicle physics: `updateDrive()` maths moved to `stepVehicle(v, input, dt, blocked)`; the player feeds keyboard input, the AI feeds a path follower | `web/world/vehicle.js` |
| Traffic: pure-pursuit lane following, keeps **left** of the centreline by `min(2.2, w × 0.25)`, weighted-random junction choice preferring straight on, U-turn only at dead ends, target speed by road kind, slows for bends, car following (match within 9 m, stop within 3.2 m), stops for the player on foot, respawns out of sight if wedged > 4 s | `web/world/traffic.js` |
| All vehicles — moving, parked, wheels — in **one BatchedMesh**; per-instance culling; wheels spin; paint colour per car; head/tail lights glow at dusk | `traffic.js` |
| Parked cars in the 3 `parking` areas and kerbside on residential/service roads, placed with `blocked()` | `traffic.js` |
| Player can still drive any auto (moving or parked); on leaving, it rejoins traffic if it is on a road | `main.js` |
| `?life=0` → no moving traffic, no parked cars, 15 parked autos (the pre-life state) | `main.js` |

### Numbers

Graph: 537 nodes, 656 edges, 47.7 km of drivable road; largest connected part 486 nodes
(traffic stays on it); 159 one-way edges; 0 one-way traps.

| | `?life=0` | life on |
|---|---|---|
| Vehicles | 15 parked autos | 80 moving (≈58 % autos, 42 % cars) + 46 parked cars + 8 parked autos = 134 |
| Draw calls, road view / campus core | 75 / 77 | 77 / 78 (**+2 max**, as required) |
| Triangles, road view / campus core | 196,516 / 205,228 | 198,400 / 214,996 |
| Simulated near the player | — | 26 within 300 m (target ~25) |
| Traffic CPU per frame | — | 0.17 ms (all simulation incl. recycling) |
| Frame time, same page, traffic mesh on vs hidden (1080p, median of 6 × 12 frames) | 3.43 ms | 4.33 ms |
| Wire bytes added | — | ~0 (geometry is generated; `traffic.js` + `vehicle.js` + `roadgraph.js` ≈ 9 KB gzip) |

Correctness checks over 30–40 simulated seconds:

- inside a building: **0 / 1,032** samples
- off the carriageway (> w/2 + 1.5 m from the centreline): 2 / 210 samples, at junctions
- on the wrong side of the centreline: 4 / 210 samples (≈ 2 %), all while turning at junctions
- vehicles that had to respawn for being stuck: 0 in the test run

The frame-time difference (+0.9 ms) is measurable but small; the spread between runs was
2.3–7.1 ms, so treat it as approximate. The brief's "no measurable FPS change" is therefore
**not** strictly met.

Screenshots: `traffic-off-on.png` (all three times of day, same camera), full size in
`life-{morning,noon,evening}-{off,on}.png`.

### Deviations, and why

1. **Car model is a placeholder blockout**, and there are no motorcycles, scooters,
   e-rickshaws, bicycles or buses yet. The brief's sources (Sketchfab) need an account
   login, which I can't create; the vehicle mix waits for real models.
   The blockout is built from boxes in `traffic.js` and will be replaced, not shipped as final.
2. **Traffic bubble.** The brief says freeze vehicles beyond 300 m and keep their positions.
   With 48 km of road, 80 vehicles left alone gave only 6–8 near the player. So vehicles more
   than 500 m away are moved, a few at a time, to roads 160–300 m away **behind the camera**
   (never into view). The 300 m freeze still applies to everything else.
3. **AI ignores tree trunks for collision** (buildings and map edge only), because roadside
   trees sit close to narrow service lanes and would wedge vehicles. Trees are planted clear of
   carriageways by `convert.py`, so this does not show.
4. **One shared BatchedMesh for moving and parked vehicles**, rather than parked ones being
   separate: it keeps the whole fleet at +2 draw calls.
5. Player and AI share physics, but the player's top speed stays 15 m/s (as before); AI autos
   are capped at 12, cars at 16.

### Wrong about the codebase

- "The other 14 auto-rickshaws … lines 513-514 / 360-377": line numbers had drifted, but the
  behaviour was as described — only `riding` was ever updated.
- `scene.json` roads had **no one-way information**; it had to be added to `convert.py`.
- Only **3** of the 49 areas are `parking`.

## Items 2–5 — not started

They depend on assets the brief wants from **Ready Player Me, Mixamo and Sketchfab**, all of
which require an account. I can't create accounts or enter passwords; the user needs to sign
in (in the browser pane) before those downloads, and each one will be confirmed with its
licence and size and recorded in `data/ASSETS.md`.
