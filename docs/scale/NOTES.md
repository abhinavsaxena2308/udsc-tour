# Compressed map (half ground distances)

The real campus took too long to walk. `tools/convert.py` now multiplies every ground
coordinate by `HS = 0.5`, so every distance is half and the ratio between any two places is
unchanged. Road widths use the same factor (`RS = 0.5`).

What stays real size: building heights (levels), the player, pedestrians, vehicles, trees
and bushes.

| | before | after |
|---|---|---|
| Map | 1,368 × 1,781 m | 684 × 891 m |
| Drivable road graph | 47.7 km | 25.1 km |
| Trees | 10,225 | 6,448 (thinned to ≥ 4 m apart, tallest kept, since they keep real size) |
| Bushes | 597 | 541 (≥ 2.2 m apart) |
| Buildings / roads / POIs | 804 / 430 / 147 | 804 / 436 / 147 |
| `campus.glb` | 588 KB | 574 KB |

Side effects:

- Building footprints are half as wide and deep at the same height, so houses look
  narrower and taller.
- Narrow colony lanes (residential 3.25 m) fit one car each way with little room.
- Traffic radii follow the smaller map (simulate 200 m, recycle from 320 m, respawn 110–200 m
  behind the camera), and a vehicle only spawns where its lane is clear of walls. Check:
  0 / 11,200 vehicle samples inside a building, from seven places around the map.
- The minimap shows 200 m across (was 320 m).

Rebuild: `python tools/convert.py`, then `blender -b -P tools/build_map.py`, then
`npm run compress`. Set `HS = 1` and `RS = 1` in `convert.py` to go back to real distances.

Captures: `aerial-before-after.png` (same framing; the old camera is twice as far, hence the
haze), `street-1.png`, `street-2.png`.
