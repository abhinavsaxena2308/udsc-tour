# DU South Campus — Virtual Tour

A browser-based third-person tour of University of Delhi, South Campus, built from real
OpenStreetMap data and rendered with three.js.

Walk or drive an auto-rickshaw around the campus, jump to named places, and switch between
morning, noon and evening lighting.

## Run

```bash
npm install
npm run dev          # Vite dev server
npm run build        # production build -> dist/
npm run preview      # serve dist/
npm run serve        # no-build server: node server.js -> http://localhost:5180
```

Controls: `W A S D` move (jog by default), `Shift` sprint, hold `Alt` to walk, `Space` jump, mouse to look, `F` enter/exit auto,
`T` places menu, `L` time of day, `H` horn (in the auto), `M` mute.

URL options: `?q=low|mid|high` post-processing tier, `?post=0` disable post-processing,
`?look=toon` the illustrated look (ink outlines, strong grade) instead of the default realistic one.

## Rebuild the map

```bash
python tools/convert.py                   # data/osm_raw.json -> web/assets/scene.json
python tools/trees.py                     # canopy data -> data/trees.json (needs rasterio)
python tools/convert.py                   # again, to place the real trees
blender -b -P tools/build_map.py          # -> web/assets/campus.glb, veg.glb (Draco)
npm run compress                          # textures -> KTX2, character assets
npm run zone                              # cut scene.json + campus.glb to data/zone.json
python tools/luts.py                      # colour-grading LUTs
```

### Character animations from Mixamo (optional)

Download clips from [mixamo.com](https://www.mixamo.com) as FBX Binary, 30 fps, "In Place"
ticked where offered; save one of them "With Skin" and the rest "Without Skin". Name each file
after its clip (`Idle.fbx`, `Walk.fbx`, `Run.fbx`, ...) and put them in `data/char_src/mixamo/`, then:

```bash
npm run mixamo                            # FBX -> data/char_src/mixamo.glb (no Blender needed)
npm run compress                          # -> web/assets/char/anims.glb
```

Without `mixamo.glb`, the build falls back to the three.js Soldier clips.

The tour covers only the area in `data/zone.json`: the campus outline drawn on Google Maps
(South Campus up to Durgabai Deshmukh South Campus metro), registered to the OSM roads.
`npm run zone` keeps buildings, trees and places inside it, cuts roads and ground areas 12 m
outside it, and the player cannot walk past that line.

## Layout

- `web/` — the tour (`main.js`, `render/` post-processing, G-buffer, time of day)
- `tools/` — data pipeline (OSM conversion, tree detection, Blender build, compression, LUTs)
- `data/` — source data
- `model/` — Blender scene and a preview render
- `docs/` — per-phase reports with before/after captures

## Data and asset credits

- Map data © OpenStreetMap contributors, available under the
  [ODbL](https://www.openstreetmap.org/copyright).
- Tree positions derived from the Meta / WRI Global Canopy Height map (1 m), CC BY 4.0.
- Footstep and UI sounds from Kenney's [Impact Sounds](https://kenney.nl/assets/impact-sounds) and
  [Interface Sounds](https://kenney.nl/assets/interface-sounds), CC0 (`npm run audio` rebuilds them).
  Ambiences, the auto-rickshaw engine, the horn and the music are synthesised in `web/audio/`.
- Bush models from Kenney's [Nature Kit](https://kenney.nl/assets/nature-kit), CC0. Trees (kikar, neem, ashoka,
  peepal, gulmohar) are generated in code: `web/world/kikar.js`, `web/world/streetTrees.js`.
  To rebuild `web/assets/trees.glb`, extract the kit to `data/kenney_src/extracted/` and run `npm run trees`.
- Character animations from [Mixamo](https://www.mixamo.com) (Adobe): Breathing Idle, Standard Walk,
  Standard Run, Fast Run, Run To Stop, Jumping Up, Jump, Falling Idle, Falling To Landing; the
  raw downloads are not in the repository. Fallback clips from the three.js examples (`Soldier.glb`). Character model
  from the three.js examples (`readyplayer.me.glb`, Ready Player Me). Check their licences
  before any commercial use.
