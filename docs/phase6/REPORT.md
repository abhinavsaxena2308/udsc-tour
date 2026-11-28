# Phase 6 — Audio

Measured 2026-11-29, no-build server and Vite build, Chromium (Claude desktop browser pane).

## What shipped

| Piece | File | How |
|---|---|---|
| Controller | `web/audio/controller.js` | `THREE.AudioListener` on the camera; ambience / sfx / ui / music buses; volume + mute saved in `localStorage` (`sct.audio.v1`); suspends when the tab is hidden |
| Zone ambiences | `web/audio/ambiances.js` | synthesised beds for road, lawn, canteen, market, library, sports, metro + always-on wind; crossfaded with `setTargetAtTime(…, 0.5)` (~1.5 s to settle) |
| Zone detection | `createZoneSampler(scene.json)` | road = distance to trunk/primary/secondary/tertiary roads; canteen = food POIs; market = shop/food POI density; library = POIs named "library"; sports = pitch areas; metro = station/railway POIs; lawn = campus boundary + park/grass areas |
| Footsteps | `web/audio/footsteps.js` | stepped from the walk/run clip phase (0 and 0.5 of the cycle); surface from scene.json: asphalt, paving (footways), grass (park/grass/pitch/playground), dirt (campus ground); landing thud after a jump |
| Auto-rickshaw | `web/audio/vehicle.js` | synthesised two-stroke engine (sawtooth + sub square through a soft clipper, chopped at the firing rate) as a `THREE.PositionalAudio` on the auto; pitch follows `a.speed`; crank on entering, stall on leaving; double "pom-pom" horn on **H** |
| UI | Kenney Interface Sounds | click, hover, menu open/close, teleport, time-of-day switch, start confirm |
| Music | `web/audio/music.js` | generated pads + sparse plucked phrases in a Yaman-flavoured D scale; the low tier uses fewer voices |
| HUD | `web/index.html` | "Awaaz" slider + "Chalu/Band" button under the time slider; **M** toggles mute |

## Numbers

| | Value |
|---|---|
| Sound files shipped | 17 Ogg (138,051 bytes) + 17 MP3 fallbacks (53,069 bytes, fetched only when the browser cannot play Ogg Vorbis) |
| Audio payload, any tier | **138 KB** (Ogg) — the 2 MB mobile budget is not close |
| AudioContext before the first click | `null`; no audio requests either |
| Console autoplay warnings | none |
| JS bundle (gzip) | 297 KB → 309 KB |

Output level at the listener (RMS over ~1 s, volume 0.8):

| Spot | Active zones (0–1) | Level |
|---|---|---|
| Cafe in Satya Niketan | canteen 0.97, market 1.0, road 0.98 | −26.6 dBFS |
| Library | library 0.96, lawn 0.75 | −43.6 dBFS |
| Pitch edge | sports 1.0, lawn 0.75 (surface: grass) | −31.8 dBFS |
| Secondary road | road 1.0 (surface: asphalt) | −27.7 dBFS |
| Auto idling / at 43 km/h | engine | −23.4 / −20.7 dBFS |
| Muted | — | ≈ −68 dBFS (silence) |

The levels were measured by driving `audio.update()` directly, because the browser pane was
hidden and `requestAnimationFrame` does not run there. **Nobody has listened to it yet**: the
mix balance, the engine timbre and the music need a human ear.

## Deviations from the brief, and why

1. **Most sounds are synthesised, not recorded files.** The brief asks for recorded ambience loops
   and a music track with high/mobile variants. No CC0 recordings were available without an
   account (Freesound needs a login), and synthesis keeps the whole audio payload at 138 KB.
   The trade-off: canteen chatter and traffic are impressionistic, not realistic. Dropping
   real recordings into the zone beds later is a small change in `ambiances.js`.
2. **MP3 fallback for the sample files only.** Synthesised sounds need no files. ffmpeg is not
   installed, so `tools/audio.mjs` decodes the Ogg with a wasm Vorbis decoder and encodes MP3
   with `@breezystack/lamejs`. The choice is made with `canPlayType('audio/ogg; codecs="vorbis"')`
   rather than a Safari user-agent check.
3. **Sounds live in `web/public/audio/`** (copied as-is by Vite, served by `server.js` too), so
   the 34 files need no individual `new URL()` lines.
4. **Footsteps use two samples sets** (Kenney has concrete and grass): asphalt and paving are the
   concrete set at different pitch and level; dirt is the grass set pitched down.
5. **Only the player's auto makes engine sound.** Parked autos are silent; the brief does not
   ask for ambient traffic vehicles.

## Sources

- Kenney Impact Sounds and Interface Sounds, CC0 (downloaded with permission; zips kept in
  git-ignored `data/kenney_src/`).
