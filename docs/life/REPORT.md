# Ambient life (life.txt) — progress

Order from the brief: 1 traffic → 2 pedestrians → 3 shop crowds → 4 birds → 5 animals.
**Done so far: item 1 (traffic, placeholder car models), item 2 (pedestrians, one base
avatar), item 3 (shop crowds) and item 4 (birds).** Item 5 is not started.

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
| Draw calls (`renderer.render`, incl. shadow pass) | 72 | 74 (**1 draw call** for all people + 1 in the shadow map; item 3 later added a mid-LOD layer, +1) |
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
3. **No far billboards.** People are not drawn beyond 120 m (a few pixels tall), so there is
   a small pop rather than a fade. A mid LOD was added with item 3, see below.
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

## Item 3 — Shop and canteen crowds

No download, no login: same crowd mesh, same avatar.

### What shipped

| Piece | Where |
|---|---|
| Standing people at every food POI (restaurant, cafe, fast_food, ice_cream, coffee, …) and at shops (convenience, clothes, pharmacy, copyshop, …): 3–8 per food POI, 2–4 per shop | `web/world/crowds.js` |
| Placement: nearest open ground to the POI, a loose cluster in front of it; most face the counter, ~40 % of neighbours pair up facing each other; 0.75 m apart, never inside `blocked()` | `crowds.js` |
| Traffic lanes stay clear: on narrow lanes (≤ 8 m) people may stand on the strip in front of the shops, outside the traffic lane; on wider roads they must be off the carriageway | `crowds.js` |
| Dense markets are thinned: a POI with many shops within 35 m gets fewer people (×0.35–1), or Satya Niketan's lanes filled wall to wall | `crowds.js` |
| Idle only, each with its own phase and speed; now and then someone turns to glance around and settles back | `crowds.js` |
| Walkers steer around the standing people | `pedestrians.js` |
| **Mid LOD for the whole crowd:** a second layer with the same vertices and a meshoptimizer-simplified index (13,821 → 3,731 tris), used beyond 35 m; it casts no shadow. Walkers and shop crowds share one draw list (`crowd.begin / push / end`) | `web/world/crowdmesh.js`, `main.js`, `server.js` (importmap entry) |
| Walker density near food POIs capped lower, so the market no longer pulls every walker in | `pedestrians.js` |

### Numbers

| | |
|---|---|
| Standing people | 106 at 68 POIs (all 57 food POIs have people) |
| Densest spot | ~29 standing within 40 m in Satya Niketan |
| Draw calls, market view, crowd hidden → shown | 77 → 80 (near layer + its shadow + mid layer). Walkers + shop crowds together: **+3** |
| Triangles, same view | 198,449 → 590,367 (5 near, 68 mid drawn) |
| Frame time, same view | 0.83–1.29 ms either way (noise, pane hidden) |
| CPU per frame | shop crowds 0.014 ms; walkers 0.14 ms in that view |
| Startup | crowd build ~115–380 ms (varies run to run; now includes the simplifier) |
| Wire bytes added | meshopt simplifier bundled: +57 KB raw / +22 KB gzip in the main chunk; `crowds.js` ≈ 3 KB gzip |
| Inside a building | 0 standing, 0 / 3,000 walker samples |

Screenshots: `shops-off-on.png` (Satya Niketan, same camera, crowd hidden vs shown, morning /
noon / evening), full size in `shop-{morning,noon,evening}-{off,on}.png`; `shop-closeup.png`.

### Deviations, and why

1. **+3 draw calls for people, not 1.** The mid LOD is its own instanced mesh (and the near
   layer has a shadow pass). Without it the market view drew 2.5 M triangles; with it, 0.59 M.
   The brief's item 2 limit (one draw call) was traded for this.
2. **Every food POI in the OSM data is in Satya Niketan market**, so that is where all
   crowds are. The campus has no mapped canteen, and the `canteen` audio only plays near
   those POIs too, so every place with crowd audio now has people.
3. **No seated people, no eating / talking gestures**: only the Soldier's Idle exists
   (no Mixamo without a login).
4. **Fewer than 3–8 per POI where shops are packed together** (thinned ×0.35–1), or there
   would be ~400 people in a few lanes.

## Item 4 — Birds

No download, no login: the bird is generated in code (~207 triangles: ellipsoid body and
head, flat wings, tail and beak), so `data/ASSETS.md` still has no rows.

### What shipped

| Piece | Where |
|---|---|
| One `InstancedMesh` for every bird; wings flap in the vertex shader (per-instance phase, rate, amplitude, fold), the head pitches down for pecking; per-instance colour (pigeon greys, crow black) | `web/world/birds.js` |
| **Pigeon flocks** (7 flocks, 15–28 birds): closed Catmull-Rom loops over the campus, the market and the largest greens, sampled every ~4 m. Each sample's altitude clears every roof within 18 m by 7 m+ (min 16 m), so no loop passes through a building. Birds trail the leader point with a slow wobble, bank into turns, glide now and then | `birds.js` |
| **Crows** (59): 2–4 on parapet edges (y = building height) of campus / near-green buildings, or one on a rooftop water tank (tank tops read from the map's `water_tanks` mesh). They glance around; when the player comes within ~9 m they fly a curved path to another free perch 20–250 m away, or loop out and back if none is free | `birds.js`, `main.js` |
| **Ground pigeons** (14 groups, 6–12 each): on open ground off the carriageway, near greens and food POIs; peck (head bobs) and shuffle. The player within 5 m or a vehicle within 4.5 m sends them up to circle; they land on their own spots once it is clear | `birds.js` |
| Not inked by the outline pass (G-buffer category `veg`), no shadows | `main.js` |
| `?life=0` → no birds | `main.js` |

### Numbers

| | |
|---|---|
| Birds | 332: 148 in flocks, 59 crows (82 perches), 125 on the ground |
| Draw calls | **+1** (81 → 82) |
| Triangles | 207 per bird; +3,312 in a campus view with 9–16 birds drawn |
| CPU per frame | 0.02–0.09 ms (flocks and groups beyond 450 m are frozen) |
| Wire bytes | `birds.js` ≈ 9 KB gzip |
| Flight through buildings | flocks 0 / 1,523 samples; crow flights 0 / 5,591 samples (19 take-offs, 18 landed in the test) |

Screenshots: `birds-off-on.png` (ground pigeons on a campus lawn, birds hidden vs shown,
morning / noon / evening); `birds-kinds.png` (ground pigeons, a scattered group, crows on a
parapet, a flock overhead), full size in `bird-*.png`.

### Deviations, and why

1. **CPU, not GPU ping-pong.** 332 birds cost < 0.1 ms on the CPU; a GPU simulation would
   add a render target and a pass for no measurable gain.
2. **Low-poly generated birds**, not rigged models (no account for Sketchfab). They match the
   low-poly trees; up close they read as simple shapes.
3. **No 2-triangle billboards for distant birds**: at 207 triangles the whole flock costs
   less than one pedestrian.
4. **Crows don't perch on wires**: there are no wires in the map.

## Item 5 — not started

Animals need models; the no-login route is to build simple ones in code (as for the birds),
or download CC0 packs, each confirmed with licence and size and recorded in `data/ASSETS.md`.
