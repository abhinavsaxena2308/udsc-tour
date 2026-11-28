# Phase 2 — Visual identity: the post-processing stack

Measured 2026-11-29 on **Intel integrated graphics** (ANGLE `Intel(R) Graphics 0x7D45`, D3D11),
Chromium in the Claude desktop browser pane, canvas 1920×1080 at pixel ratio 1 unless noted.

## What shipped

| Piece | Where | Notes |
|---|---|---|
| G-buffer (MRT) | `web/render/post.js` `GBufferOutlinePass` | `WebGLRenderTarget(count: 2, HalfFloat)` + float `DepthTexture`. Target 0 = HDR lit colour, target 1 = view-space normal `.xy` (z reconstructed), surface category `.z`, object hash `.w` |
| Material patching | `web/render/gbuffer.js` | `onBeforeCompile` adds `layout(location = 1) out gInfo` to every scene material, the Sky shader and the label sprites |
| Categories | `CATEGORY` | sky 0, building 1, roof 2, road 3, water 4, veg 5, ground 6, actor 7, ui 8 — derived from the mesh names `build_map.py` emits |
| Per-building ids | `tools/build_map.py` → `_bid` glTF attribute | lets the outline separate neighbouring buildings that share a wall plane and a material. Survives Draco (max rounding error 0.098, recovered with `floor(x + 0.5)`) at +6 KB |
| Per-tree ids | `gl_InstanceID` + chunk offset | trunk and crown of one tree share an id |
| Screen-space outlines | `OUTLINE_FRAG` | depth (2nd derivative, relative, near/mid/far thresholds), normal crease (off on foliage), category/object-id change; distance fade 20→400 m; thickness defined at 1080p |
| Colour grading | `tools/luts.py` → `data/luts/*.cube` + `web/assets/lut/*.png` | morning / noon / evening, 32³, blended continuously on the CPU |
| Bloom | `BloomEffect` mipmap blur, half res, 5 levels | HDR threshold moved by time of day (noon 6.5 → evening 2.6) |
| Lit windows | `gbuffer.js` window mask from facade UVs | ~38 % of panes glow warm at dusk, hashed per building and window |
| God rays | `GodRaysEffect`, quarter res | high tier only; fades out as the sun leaves the view |
| Depth of field | `DepthOfFieldEffect` | wired, **off** — `window.__tour.post.setDOF(true, focus, range)` (photo mode and intro are Phase 9) |
| Anti-aliasing | SMAA HIGH (high), FXAA (mid, low) | replaces the context's MSAA |
| Tone mapping | `ToneMappingEffect` ACES, after bloom | `renderer.toneMapping = NoToneMapping`; exposure still from `renderer.toneMappingExposure` |
| Time of day | `web/render/sky.js` | one `t ∈ [0,1]` drives sun direction/colour/intensity, hemisphere light, sky (turbidity, rayleigh, mie), `FogExp2` colour + density, exposure, aerial haze, window glow, LUT blend, bloom threshold. Key **L** cycles presets, slider "Waqt" in the HUD |
| Aerial perspective | `gbuffer.js` | distant surfaces desaturate and drift toward the haze colour, on top of `FogExp2` |
| Tiers | `?q=low|mid|high` (default high), `?post=0` = old path | Phase 4 will choose the tier automatically |

## Screenshots

- `compare-street.png`, `compare-road.png`, `compare-aerial.png` — Phase 1 vs Phase 2 (noon), same camera
- `time-of-day-street.png`, `time-of-day-road.png` — Subah / Dopahar / Shaam
- full-size renders: `p2-{morning,noon,evening}-{street,road,aerial}.png`

## Numbers

### Payload (Vite build, wire bytes, cold)

| | Phase 1 | Phase 2 |
|---|---|---|
| Total | 1,886,748 | **2,022,093** |
| JS bundle (gzip) | 206 KB | 297 KB (+ `postprocessing`) |
| LUTs | — | 25,573 (three PNG strips) |
| `campus.glb` | 568,152 | 574,000 (+ `_bid` attribute) |

### Draw calls per frame (walking at Arts Block)

353 → **400** on high (scene + shadow map unchanged; +47 for the post chain: bloom mip chain, god rays,
SMAA's three passes, outline, grade). `renderer.info.autoReset` is now off and reset once per frame,
so the number covers the whole frame instead of only the last pass.

### GPU time at 1080p (EXT_disjoint_timer_query_webgl2, medians of 3 × 80 frames)

Absolute numbers drift ±1.5 ms between page loads on this iGPU (dynamic clocks), so the
breakdown below comes from toggling passes **within one session**.

| Post-processing cost | ms |
|---|---|
| High tier, first version | 9.7 – 11.0 |
| **High tier, shipped** | **7.6 – 8.8** |
| **Mid tier, shipped** (no god rays, FXAA) | **5.9 – 6.6** |
| Scene render alone (for scale) | 6.5 – 8.2 |

| Component (high tier) | ms |
|---|---|
| G-buffer clear + final copy | ~1.3 |
| Outline shader | ~1.6 |
| Bloom | ~2.0 |
| Tone mapping + LUT pass | ~1.2 |
| SMAA (3 passes) | ~1.5 (FXAA instead: ~1.7 ms cheaper than SMAA in A/B) |
| God rays (quarter res) | ~1.1 (was ~4.6 at half res) |
| Composer depth copy | ≈ 0 (measured, negligible) |

**The 3 ms budget is not met on this machine.** Every full-screen half-float pass costs ~0.7–1 ms on
this integrated GPU, and the chain has six of them on high. Options, in order of payoff:
Phase 4's adaptive DPR (post cost scales with pixels), Phase 4 tiering putting iGPUs on `mid`,
and merging tone mapping + LUT + FXAA into the outline pass if a discrete-GPU measurement is
still over budget. No discrete GPU was available to measure the intended "high tier" target.

FPS while walking: 54–59 at 1920×1080 (high), vs. 54–60 before, so the frame still fits at 60 Hz
on this machine (GPU total ≈ 16–17 ms).

### Outline stability

| Test | Result |
|---|---|
| Same view at pixel ratio 1 vs 2 (2× downscaled for comparison) | mean abs diff 1.63/255, 1.18 % pixels changed; dark-ink share 6.35 % vs 5.80 % — line weight holds across DPR |
| Camera moved 3 cm | mean abs diff 1.16/255, 1.07 % pixels changed — no shimmering on the ground plane (2nd-derivative depth test) |

## Deviations from the brief, and why

1. **Chain order: LUT after tone mapping, SMAA last.** The brief lists "outline + LUT" as step 2,
   before bloom and tone mapping. A LUT is display-referred: applied to HDR values it clips
   everything above 1.0. The shipped order is G-buffer/outline → god rays → DOF →
   bloom → ACES → LUT → SMAA/FXAA.
2. **Threshold bloom instead of SelectiveBloom.** The windows are part of the facade texture, not
   meshes; there are no street-lamp meshes; and SelectiveBloom re-renders its selection every frame.
   Windows now get a real emissive term at dusk, and bloom thresholds scene-referred HDR, so only
   lit windows, the sun disc and bright sky bloom.
3. **LUTs are 1024×32 PNG strips, not KTX2.** Block compression (ETC1S/UASTC) distorts a LUT's
   values. The PNGs are 7–10 KB each; the editable `.cube` sources live in `data/luts/`.
4. **Mid tier uses FXAA** (the brief reserves FXAA for low). SMAA's three passes cost ~1.5 ms here.
5. **God rays at quarter resolution, 32 samples**, and faded out when the sun is outside the view
   (at the brief's settings the effect cost ~4.6 ms, and a sun behind the camera projected a ghost
   sun onto the ground).
6. **DOF exists but nothing turns it on yet.** Photo mode and the intro camera are Phase 9.
7. **Pipeline extension**: `build_map.py` now writes a `_bid` vertex attribute (exported with
   `export_attributes=True`). Re-run Blender + `npm run compress` to regenerate.
8. **Labels write `ui` into the G-buffer** so outlines skip them; their MSDF replacement is Phase 9.
9. **Not a git repository**, so screenshots are saved in `docs/phase2/`, not committed.

## Not done in this phase

- A measurement on a discrete / "high tier" GPU — none available.
- Photo-mode DOF and the intro camera (Phase 9).
- Automatic tier choice and adaptive resolution (Phase 4).
