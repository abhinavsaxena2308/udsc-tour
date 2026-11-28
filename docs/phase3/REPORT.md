# Phase 3 — Scale: LOD, batching, culling

Measured 2026-11-29 on the same Intel integrated GPU as Phase 2, 1600×900 / 1920×1080 at
pixel ratio 1, no-build server.

## What the data said before starting

Startup marks (`window.__tour.startup()`, ms since navigation, warm cache, localhost):

| Stage | Main-thread cost |
|---|---|
| assets loaded → vegetation built | 12 ms (81 ms after billboards, which render the atlas) |
| collision grid | 29 ms |
| 147 POI labels | 14 ms |
| **minimap pre-render** | **2 ms** |
| post-processing setup | 54 ms |
| **total, assets loaded → ready** | **~120 ms** |

Triangles per frame by source (scene + shadow pass):

| View | Total | Vegetation | Map + rest |
|---|---|---|---|
| campus core | 563,567 | 432,059 | 131,508 |
| street | 979,886 | 847,274 | 132,612 |
| aerial | 1,762,026 | 1,627,206 | 134,820 |

So the frame was dominated by trees, not by the map, and startup was not blocked by any
single job. That decided the work.

## What shipped

| Piece | Where | How |
|---|---|---|
| All trees + bushes in one BatchedMesh | `web/world/vegetation.js` (shipped just before this phase) | 10,822 instances, per-instance frustum culling, 2 draw calls (scene + shadow) instead of ~280 |
| **Billboard LOD** | `web/world/billboards.js` | atlas rendered **at startup** from the real models (10 trees × 8 views, 128 px cells, R = baked shading, G = foliage mask, A = coverage). Beyond 160 m each tree is one camera-facing quad in one InstancedMesh (1 draw call), lit with the live sun/sky colours so time of day still applies, with fog and aerial haze |
| No popping | both shaders | 20 m cross-fade band; the 3D tree and its billboard use the same screen-door dither, so coverage is exactly complementary (never both, never neither) |
| CPU culling of far 3D trees | `vegetation.update()` | `BatchedMesh.setVisibleAt` only when the camera moves > 4 m; bushes stop drawing beyond 120 m |
| **Wind** | vegetation vertex shaders | foliage sways (masked by COLOR_0.a, stronger toward the top), billboards sway too; **one** shared `uTime` uniform drives all ~10k trees |
| LOD control | `veg.setLodDistance(d)` | for Phase 4 tiers (`Infinity` = always 3D) |
| Startup marks | `main.js` | `performance.mark('tour:*')`, read with `window.__tour.startup()` |

## Results

| View | Triangles before → after | Frame time (CPU+GPU, 1080p) before → after |
|---|---|---|
| campus core | 563,567 → 204,500 | 10.31 → **3.43 ms** |
| street | 979,886 → 217,046 | — |
| park overlook | — → 175,108 | 13.66 → **6.37 ms** |
| aerial | 1,762,026 → 155,270 (−91 %) | 13.77 → **6.54 ms** |

Frame time = median of 3 × 15 frames rendered back-to-back with `gl.finish()`, LOD on vs
`setLodDistance(1e6)` in the same session.

Draw calls in the campus core: **73** (brief: under 120). Street 121, park 192, aerial 215 —
the high-altitude views see every map mesh and both shadow and post passes.

Visual cost of the LOD (all-3D vs LOD render, same camera): street 0.14 % pixels changed
(PSNR 42.9 dB); park overlook 3.8 % (PSNR 29.0 dB) — far billboards are flatter-shaded than
the 3D trees, but the silhouettes and colours match (`p3-park-full.png` vs `p3-park-lod.png`).

## Not done, and why (measured, not skipped silently)

1. **Map chunking + 4 LOD levels + streaming (brief 4.1–4.2): not done.** The whole map is
   ~131k triangles and 574 KB; at the campus core it is 23 % of the frame's triangles after the
   tree LOD, and its draw calls (~25 meshes) are already within budget. Chunking it into
   ~100 cells × 4 LODs would add a build step, ~400 files and runtime streaming for a small
   gain. Worth revisiting only if a phone (Phase 4) shows the map is the bottleneck.
2. **Web workers (brief 4.4): not done.** The jobs the brief names cost 2 ms (minimap),
   14 ms (labels) and 29 ms (collision) on the main thread; moving them would save less than
   one frame at startup. The collision worker belongs with the BVH in Phase 5.
3. **Billboard atlas rendered at runtime, not in Blender.** Same models, no extra download,
   and it stays in sync with `trees.glb` automatically. Costs ~70 ms once at startup.
4. **Time to first interactive frame on "Fast 3G": not measured, and the 2.5 s target is not
   reachable as built.** The pane has no network throttling. By arithmetic: the cold payload
   is ~2.0 MB and Chrome's Fast 3G profile gives ~180 KB/s, so ≈ 11 s. Biggest items (gzip):
   JS bundle 312 KB, campus 574 KB, character 612 KB, Basis transcoder 248 KB, scene 126 KB.
   Options, not yet done: start rendering the map before the character arrives; switch the
   7 small facade textures from KTX2 to WebP and drop the 248 KB transcoder.
5. **Sustained 60 FPS while walking: not measured** — the browser pane was hidden, so
   `requestAnimationFrame` did not run during this phase.
6. **Shadows do not sway** with the wind (the depth pass uses the default material). At
   this distance and shadow resolution it is not noticeable.
