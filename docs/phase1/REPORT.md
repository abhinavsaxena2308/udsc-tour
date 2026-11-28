# Phase 1 — Build system and asset compression

Measured 2026-11-28, Chromium (Claude desktop browser pane), viewport 1920×1080, DPR 1.25
(canvas 2400×1350, `setPixelRatio(min(dpr, 1.5))` unchanged).

## Numbers

| | Before | After (no-build, `node server.js`) | After (`npm run build` + `npm run preview`) |
|---|---|---|---|
| Bytes on the wire, cold load | **13,283,656** | **2,207,049** | **1,886,748** (sum of `encodedBodySize`) |
| Requests | 13 | 24 (unbundled ES modules) | 11 |
| `renderer.info.render.calls` (walking, Arts Block) | 353 | 353 | 353 |
| Triangles | 529,720 | — | 529,689 |
| FPS while walking | 28 * | 54.3 | 60.3 |
| `renderer.info.memory` | 183 geo / 33 tex | 183 geo / 32 tex | 193 geo / 38 tex † |

\* The 28 FPS baseline was taken while the pane was in a different state; re-measuring the
unchanged render path a few minutes later gave 54–60 FPS. Phase 1 does not change render cost
(same draw calls and triangles), so **no FPS gain is claimed**.
† The extra geometries/textures are internal decoder resources, not scene content.

### Per asset

| File | Before | After | How |
|---|---|---|---|
| `campus.glb` | 6,431,988 | 568,152 | Draco in Blender (16-bit positions) + facades → KTX2 ETC1S |
| `veg.glb` | 17,204 | 8,572 | Draco |
| `char/Soldier.glb` → `char/anims.glb` | 2,160,468 | 106,684 | mesh/materials/textures stripped, TPose + finger tracks dropped, resampled, Meshopt |
| `char/student.glb` | 1,838,884 | 505,420 | hat/beard meshes pruned, weld + dedup, Draco, textures ≤512 px (detail maps ≤256) → KTX2 ETC1S |
| `scene.json` | 483,318 | 483,318 raw / ~126,500 gzip | gzip in both servers |
| three.js + addons | ~2.3 MB raw | 206 KB gzip (one bundle) | Vite build |
| decoders (Draco + Basis wasm/js) | — | ~363 KB gzip | new cost of compression |

Character payload: 3,999,352 → 612,104 bytes (597.8 KiB) — at the 600 KB target.

## Visual check

Fixed-camera renders at 1600×900 via `window.__tour.capture(view)`, before vs after:

| View | Mean abs diff | Pixels changed > 24/255 | PSNR |
|---|---|---|---|
| street (Arts Block) | 0.97 / 255 | 0.90 % | 36.9 dB |
| aerial | 0.39 / 255 | 0.26 % | 40.3 dB |
| road | 0.99 / 255 | 0.64 % | 36.0 dB |

Differences are confined to facade texture edges (ETC1S block artefacts on window frames);
silhouettes and geometry are unchanged. See `diff-nobuild-*.png` (×4 amplified).

## Deviations from the brief, and why

1. **Draco position quantisation is 16 bits, not 12.** The brief says 12 bits ≈ 1 mm; that is wrong
   for this map. Draco quantises over each mesh's bounding box, and the road/area meshes span
   ~1.8 km, so 12 bits = ~44 cm steps (kerbs and markings would visibly break). 16 bits = ~2.7 cm.
   Texcoords use 14 bits because facade UVs run to ~50 window bays.
2. **No decoder copies in `web/public/`.** three r187's `DRACOLoader`/`KTX2Loader` resolve their own
   decoder files with `new URL(..., import.meta.url)`, so Vite emits them automatically and the
   no-build server serves them from `node_modules`. Copying them too only produced duplicates.
3. **KTX2 lives inside the GLBs (KHR_texture_basisu), not as loose `.ktx2` files with a PNG
   fallback.** The textures were never loaded from `web/assets/tex/` — Blender embeds them in
   `campus.glb`. KTX2Loader always transcodes to *something* the GPU supports (down to
   uncompressed RGBA), so a PNG fallback path is unnecessary. `tex/*.png` are still written by
   Blender as a by-product but are not shipped.
4. **Encoder is `ktx2-encoder` (Basis Universal compiled to wasm, npm) instead of `toktx`/`basisu`.**
   Neither binary was installed; this avoids downloading an executable and keeps `npm install`
   sufficient.
5. **Character normal maps use ETC1S, not UASTC.** UASTC made the character's textures 4× larger
   than the source JPEGs (1.28 MB vs 287 KB) for detail invisible at third-person distance.
   The UASTC path is still in `tools/compress.mjs` (used when `etc1sNormals` is false).
6. **`scene.json` keys were not dropped.** Every key is read by either `main.js` or
   `tools/build_map.py`, and `buildings[].name` / `areas[].name` are needed by later phases
   (zone titles, rule 4). Coordinates were already quantised to 2 dp (trees to 1 dp). gzip does
   the work: 483 KB → ~126 KB.
7. **`server.js` injects the importmap at request time.** `index.html` no longer has one (Vite
   resolves bare imports), so the no-build server adds it to the HTML it serves. `package.json`
   stays `"type": "commonjs"` and the Vite config is `vite.config.mjs`, so `node server.js` works.
8. **`anims.glb` is 104 KB, not "well under 100 KB".** Three clips × the remaining 25 body bones,
   Meshopt-compressed.
9. **Not a git repository**, so "commit to docs/" means the files are saved in `docs/phase1/`.

## Not measured

- GPU memory: three.js does not report it. Estimate for the 7 facades: 7 × 256² RGBA8 with mips
  ≈ 2.4 MB before; transcoded to BC7/ASTC (1 byte/px) ≈ 0.6 MB after.
- Throttled "Fast 3G" load time (Phase 3 acceptance) — not part of Phase 1.

## Pipeline now

```
python tools/convert.py                   # OSM -> web/assets/scene.json
python tools/trees.py                     # canopy data -> data/trees.json (then convert.py again)
blender -b -P tools/build_map.py          # -> campus.glb + veg.glb (Draco)
npm run compress                          # facades -> KTX2; Soldier -> anims.glb; student.glb
npm run build && npm run preview          # production (dist/), or: npm run serve (no build)
```
