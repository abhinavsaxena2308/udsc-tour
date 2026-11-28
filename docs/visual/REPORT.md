# Visual direction + UI (ui.txt) — stylized realism

Direction accepted as written: PBR base lighting, real sky and sun, real geometry; the
illustration comes from post (ink lines + gentle grade), not from replacing materials.
No objection to the choice — OSM geometry is approximate, and drawing it as an intentional
illustration reads better than pushing it toward photoreal.

## What changed

| Brief § | Change | Where |
|---|---|---|
| 2.2 | G-buffer + per-object ids — already built in Phase 2 (MRT, `_bid` building ids, instance ids) | `render/gbuffer.js` |
| 2.3 | Outlines rewritten for architecture: only building / roof / actor pixels draw a line; **no lines on terrain, roads, water or vegetation**; a tree in front of a wall is ignored; the id term is weighted highest (`uEdgeWeights` id 1.0, depth 0.75, normal 0.6); silhouettes drawn once, on the near side; fade 30→350 m; smooth margin 0.2; **integer `texelFetch` sampling** with whole-texel thickness so DPR changes cannot shift the sample points | `render/post.js` |
| 2.4 | LUT applied at **70 %** (`setLutIntensity`); noon regraded high-key / low-saturation; evening shadows pushed magenta | `tools/luts.py`, `post.js` |
| 2.5 | Material table by name: facade/road roughness clamped (0.55–0.85), metalness 0 except glass and the auto body, `envMapIntensity` per group; character normal maps × 0.7 | `render/materials.js` |
| 2.5 | Soft sky environment (PMREM from the live Sky, rebuilt ≤ every 250 ms when time changes, `scene.environmentIntensity` 0.1) | `render/materials.js` |
| 2.6 | Bloom limited to buildings (lit windows, glass glints) and actors (headlights, now emissive at dusk) | `post.js` |
| 3.3 | 147 CanvasTexture sprites → **one SDF atlas, one draw call** for all labels, pills and leader lines; drawn after post (colours not tone-mapped); occlusion against building footprints + heights; screen-space collision; 520 m / 110 m opacity ramps; leader lines | `ui/labels.js`, `ui/sdf.js`, `workers/label.js` |
| 3.4 | Warm neutral design tokens on `:root`, translucent panels with backdrop blur, 14 px radius, DU-red accent, wayfinding accent, Fraunces display face (start + places titles only), UI tint follows time of day | `index.html` |
| 3.4 a11y | focus rings on everything; places list: text filter, ↑/↓ navigation, Enter jumps to first match, Esc closes; `prefers-reduced-motion` stops the start-screen orbit and transitions; aria labels on canvas, minimap, compass, dialogs; panels ≥ 0.88 opaque so text keeps ≥ 4.5:1 on any backdrop | `index.html`, `main.js` |
| 3.4 | 390 px layout: smaller minimap, condensed key hints, single-column places list, no horizontal overflow (measured) | `index.html` |
| 3.5 | New copy kept Hinglish: "Jagah chuno", "Jagah ka naam likho…", "Koi jagah nahi mili — kuch aur likh ke dekho.", "Waqt", "Awaaz", "Chalu / Band" | `index.html` |

## Screenshots (this folder)

- `after-times-{street,core,road}.png` — Subah / Dopahar / Shaam, same cameras
- `outlines-off-on-{street,core,road}.png` — what the outline pass contributes
- `vd-*.png` — full-size renders; before = `../phase2/p2-*` and `../phase1/*`
- `ui-start-desktop.jpg`, `ui-places-filter.jpg`, `ui-hud-desktop.jpg`, **`ui-hud-390px.jpg`**
- `labels-market.jpg`, `labels-market-zoom.png`, `labels-leader.jpg`

## Measurements

| | Value |
|---|---|
| Label draw calls | 1 (was 147 sprites → up to 147 calls) |
| Label atlas | 1 texture (was 147 canvas textures); built in a worker, 75 ms wall time, main thread free (180 ms blocking before the worker) |
| Labels near the Satya Niketan market | 54 candidates → only non-overlapping, unoccluded ones shown |
| Post overhead at 1080p, wall-clock method | **0.87 ms** (full frame 4.16 ms vs scene-only 3.29 ms, `gl.finish()`, median of 3×15 frames) |
| Post overhead, timer-query method (Phase 2) | 7.6–8.8 ms |

**The two GPU measurements disagree by ~8×, so the 3 ms acceptance is not reliably
established.** The wall-clock run happened with the browser pane hidden (GPU clocks and
compositing differ); the timer-query run in Phase 2 had the pane visible. The scene-only path
also renders to the canvas without the MRT, so it is not a perfect baseline. Needs a re-run
with the pane visible, ideally on a second machine.

## Deviations, and why

1. **SDF, not MSDF, and generated at runtime, not in a tool step.** All 145 label names are
   Latin (plus é and ’), the system UI font is already on every device, and a single-channel
   SDF at 64 px cells stays crisp at label sizes. No font download and no build step; the
   atlas is rasterised in `workers/label.js` (as the brief asked for the worker).
2. **Selective bloom via the G-buffer, not pmndrs SelectiveBloomEffect.** SelectiveBloom
   re-renders the selected objects with the scene's lights (and shadow maps). The outline
   pass already knows each pixel's category, so it writes a 0/1 bloom mask into alpha and the
   bloom's luminance pass multiplies by it. Same selection (buildings → windows and glass,
   actors → headlights), zero extra draws. Alpha is reset to opaque after grading.
3. **LUTs stay PNG strips, not KTX2** (block compression distorts LUT values; see Phase 2).
4. **Outlines also exclude the sky/ground side of a silhouette**, so each edge is one line on
   the building, not a two-pixel band — a small extension of "no terrain lines".
5. **Google Fonts link for Fraunces.** This is a runtime request to fonts.googleapis.com;
   offline it falls back to Georgia. Self-hosting the font file is a later option.
6. **Not done yet:** the colour-blind-safe quest palette (there are no quests until Phase 7),
   zone titles (with Phase 7), WebGL speech bubbles / name tags / waypoints (later phases),
   settings for FOV, quality tier and key remapping (Phase 4 / 9).

## What the brief got wrong about the codebase

- **There are no normal maps on the map** (`campus.glb` facades are colour-only), and the
  "tiling procedural normals" do not exist — only the character has normal maps, now ×0.7.
- **There was no environment map**, so "lift `envMapIntensity`" had nothing to act on; a sky
  PMREM environment was added to make it meaningful.
- **There are no street-lamp meshes** (OSM has 36 `street_lamp` points, but nothing is built
  from them), so lamp bloom has nothing to select yet.
- `facade_glass` is named `wall_glass` in `campus.glb`.
- The category map in the brief omits actors and UI; the code also has `actor: 7` (player,
  autos) and `ui: 8` (labels).
