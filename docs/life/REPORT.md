# Ambient life (life.txt) — progress

Order from the brief: 1 traffic → 2 pedestrians → 3 shop crowds → 4 birds → 5 animals.
**Done so far: item 1 (traffic, placeholder car models) and item 2 (pedestrians, one base
avatar).** Items 3–5 are not started.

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

## Item 2 — Pedestrians

Built without any new download or login: the crowd is made at startup from the student
avatar (`student.glb`) and the Idle / Walk / Run clips (`anims.glb`) that the player already
uses. So `data/ASSETS.md` has no new rows yet.

### What shipped

| Piece | Where |
|---|---|
| Batched skinned crowd: one `InstancedMesh`, skinning in the vertex shader from a baked bone texture (82 rows = Idle 30 + Walk 31 + Run 21 frames, 67 bones × 3 texels). Per instance: two frame rows + blend weight (idle ↔ walk cross-fade), part flags, colours | `web/world/crowdmesh.js` |
| One material: the avatar's head / clothes / shoes / eye textures are drawn into a 2048×1024 atlas render target at startup | `crowdmesh.js` |
| Variety per instance: top / bottom / shoe colour (Delhi-campus palette; the weave stays as brightness detail), skin tone, hair shade, short or long hair (42 %), backpack (45 %) or sling bag (17 %), height 0.93–1.07 | `crowdmesh.js`, `web/world/pedestrians.js` |
| Walkable graph: footway / path / pedestrian / steps / track + every drivable road as pavement (w/2 + ~1 m off the centreline) + park / plaza outlines as loops (879 edges) | `pedestrians.js` (uses `roadgraph.js`) |
| Behaviour: destination POI weighted toward food / metro / colleges, biased random walk to it, stand 4–16 s on arrival; stop to check the phone now and then; 1.1–1.6 m/s, ~6 % run; ~30 % in pairs / threes abreast; ~8 % in talking rings (2–3 facing each other, stood back from the kerb) | `pedestrians.js` |
| Avoidance: separation within 1.2 m (people and the player, 2 m grid), every step checked with `blocked()` incl. tree trunks, sidestep ±30–90° when blocked | `pedestrians.js` |
| Density by zone: edge weight grows near food / metro / college POIs, footpaths ×1.6, trunk roads ×0.6 | `pedestrians.js` |
| Bubble like traffic: agents > 165 m away are moved to spots 35–150 m away, behind the camera when within drawing range | `pedestrians.js` |
| Traffic now stops for pedestrians in front of it, not only the player | `traffic.js` |
| `?life=0` → no crowd at all | `main.js` |
| **Fix:** the retargeted hips left the feet ~0.15 m above the path (player too). Feet are measured once in the Idle pose and the body is lowered so soles rest on the path (y = 0.22) | `main.js`, `crowdmesh.js` |

### Numbers

Measured with the browser pane hidden (it throttles), 1280×960 canvas, not 1080p.

| | crowd hidden | crowd on |
|---|---|---|
| Agents | — | 100 spawned, all simulated (within 165 m), 30–32 drawn in a campus-core view |
| Within 120 m of the player | — | 47–52 |
| Draw calls (`renderer.render`, incl. shadow pass) | 72 | 74 (**1 draw call** for all people + 1 in the shadow map) |
| Triangles | 261,109 | 1,173,295 (13,431 per person, drawn twice: colour + shadow) |
| Frame time, same view, median of 8 × 12 frames | 1.85 ms | 1.91 ms (cleanest run; later runs were 6–12 ms either way because of throttling) |
| Pedestrian CPU per frame | — | 0.4–0.6 ms (one noisy run 1.4 ms) |
| Startup (atlas + merge + bake + readback) | — | ~380 ms |
| Wire bytes added | — | ~0 (generated); `crowdmesh.js` + `pedestrians.js` ≈ 14 KB gzip |

Correctness over 60 simulated seconds (100 agents, sampled every second):

- inside a building / within a tree trunk's radius: **0 / 6,000** samples
- pairs closer than 0.4 m: 4–13 sample-pairs (brief moments while passing in groups)
- talking rings standing on a carriageway: 0
- stuck agents: 0

Screenshots: `pedestrians-off-on.png` (same camera, crowd hidden vs shown, morning / noon /
evening), full size in `ped-{morning,noon,evening}-{off,on}.png`; `ped-closeup.png` (long
hair, backpack); `ped-feet.png` (crowd next to the player, both on the ground).

### Deviations, and why

1. **One base avatar, not 8–12.** Every extra avatar the brief names (Ready Player Me,
   Mixamo, Sketchfab) needs an account login. Variety is colours, skin tone, hair, bags and
   height on the one RPM body, which wears a suit with a waistcoat and bow tie. So there is
   **no kurta, salwar kameez or saree yet**, and everyone has the same face and build. This
   is the biggest gap against the brief. MakeHuman (open source, CC0 output, no account)
   could fill it later.
2. **No new animations.** Only the Soldier's Idle / Walk / Run exist. Talking rings and
   phone stops use Idle, so standing people hold the Soldier's slightly wide-armed idle.
3. **No mid LOD and no far billboards.** Everyone is full detail (13.4k tris) up to 120 m
   and not drawn beyond. Adding a decimated LOD would mean a second draw call (or a
   simplifier in the browser); the measured GPU cost here was small, but the triangle count
   (+0.9 M) will matter on weak GPUs. A person at 120 m is a few pixels tall, so the cut is
   barely visible, but it is a pop, not a fade.
4. **`InstancedMesh` + bone texture indexed by frame**, not abeto's `BatchedMesh` + one
   skeleton per instance. All people share one geometry, so instancing is simpler and the
   bone texture holds animation frames (82 rows) instead of 64 live skeletons; still one draw
   call. Phase 8 (multiplayer) would need per-player poses, which this texture can also hold
   by adding rows.
5. **100 agents, not 40–60.** With 64, only ~25 were in view on the open lawns; with 100,
   47–52 are within 120 m. Still one draw call.
6. **No benches.** `scene.json` has no `bench` POIs (the brief assumed it did).
7. **No dedicated graph worker.** Building the walkable graph takes a few ms on the main
   thread, so the worker was not worth it.

### Wrong about the codebase

- "`scene.json.pois` has `kind: 'bench'`": it has none.
- The retargeted animation sets bone rotations in world space, so turning the avatar before
  baking has no effect; yaw is applied per instance instead.

## Items 3–5 — not started

Shop crowds can reuse the same crowd mesh (standing rings at food / shop POIs). Birds and
animals need models; the no-login route is to build simple ones in code, or download CC0
packs, each confirmed with licence and size and recorded in `data/ASSETS.md`.
