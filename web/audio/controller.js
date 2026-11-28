// Audio controller. Nothing is created until start() runs from the first user gesture
// ("Tour shuru karo"), so there is no AudioContext and no autoplay warning before that.
//
//   listener (on the camera) -> master
//     ambience bus   zone beds, crossfaded by position (ambiances.js)
//     sfx bus        footsteps, horn, auto engine (positional)
//     ui bus         clicks, menu, teleport
//     music bus      generated pads (music.js)
import * as THREE from 'three';
import { noiseBuffer, gain } from './synth.js';
import { createAmbiences, createZoneSampler } from './ambiances.js';
import { createFootsteps, createSurfaceSampler } from './footsteps.js';
import { createVehicleSound } from './vehicle.js';
import { createMusic } from './music.js';

const SAMPLES = {
  hard: [0, 1, 2, 3, 4].map((i) => `step_hard_${i}`),
  grass: [0, 1, 2, 3, 4].map((i) => `step_grass_${i}`),
  ui: ['ui_click', 'ui_hover', 'ui_open', 'ui_close', 'ui_teleport', 'ui_switch', 'ui_confirm'],
};
const STORE = 'sct.audio.v1';

function loadPrefs() {
  try { return { volume: 0.8, muted: false, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { return { volume: 0.8, muted: false }; }
}
function savePrefs(p) { try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* private mode */ } }

/**
 * @param {object} p
 * @param {THREE.Camera} p.camera
 * @param {object} p.scene      scene.json (zones and surfaces are derived from it)
 * @param {string} p.baseUrl    folder holding the .ogg / .mp3 files
 * @param {'low'|'mid'|'high'} p.tier   'low' uses fewer synth voices
 */
export function createAudio({ camera, scene, baseUrl, tier }) {
  const prefs = loadPrefs();
  const zoneAt = createZoneSampler(scene);
  const surfaceAt = createSurfaceSampler(scene);
  let ctx = null, listener = null, master = null, buses = null;
  let amb = null, steps = null, vehicle = null, music = null, ui = {};
  let zoneT = 0, ready = false, lastSurface = null;

  const ext = (() => {
    const a = document.createElement('audio');
    return a.canPlayType?.('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3';
  })();

  async function loadBuffer(name) {
    const res = await fetch(`${baseUrl}${name}.${ext}`);
    return ctx.decodeAudioData(await res.arrayBuffer());
  }

  function applyVolume() {
    if (!master) return;
    master.gain.setTargetAtTime(prefs.muted ? 0 : prefs.volume, ctx.currentTime, 0.05);
  }

  async function start() {
    if (ctx) return;
    listener = new THREE.AudioListener();
    camera.add(listener);
    ctx = listener.context;
    if (ctx.state === 'suspended') await ctx.resume();
    master = listener.getInput();
    buses = {
      amb: gain(ctx, 0.9), sfx: gain(ctx, 1.0), ui: gain(ctx, 0.6), music: gain(ctx, tier === 'low' ? 0.45 : 0.55),
    };
    for (const b of Object.values(buses)) b.connect(master);
    applyVolume();

    const lite = tier === 'low';
    const noise = noiseBuffer(ctx, 4);
    amb = createAmbiences(ctx, buses.amb, noise, { lite });
    vehicle = createVehicleSound(ctx, listener, buses.sfx);
    music = createMusic(ctx, buses.music, { lite });

    const names = [...SAMPLES.hard, ...SAMPLES.grass, ...SAMPLES.ui];
    const bufs = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await loadBuffer(n).catch(() => null)])));
    steps = createFootsteps(ctx, buses.sfx, {
      hard: SAMPLES.hard.map((n) => bufs[n]).filter(Boolean),
      grass: SAMPLES.grass.map((n) => bufs[n]).filter(Boolean),
    });
    ui = Object.fromEntries(SAMPLES.ui.map((n) => [n.slice(3), bufs[n]]));
    ready = true;

    // a hidden tab goes quiet; it picks up again on return
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend(); else ctx.resume();
    });
  }

  function playUI(name, volume = 1) {
    const buf = ui[name];
    if (!ready || !buf) return;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    const g = gain(ctx, volume);
    s.connect(g).connect(buses.ui);
    s.start();
    s.onended = () => g.disconnect();
  }

  /**
   * Per frame.
   * @param {number} dt
   * @param {{ x:number, z:number, mode:'foot'|'drive', speed:number, grounded:boolean, phase:number, autoSpeed:number }} st
   */
  function update(dt, st) {
    if (!ready || ctx.state !== 'running') return;
    if ((zoneT -= dt) <= 0) {
      zoneT = 0.25;
      amb.setWeights(zoneAt(st.x, st.z));
      lastSurface = surfaceAt(st.x, st.z);
    }
    amb.update(dt);
    music.update();
    if (st.mode === 'foot' && lastSurface) steps.update(st.phase, st.speed, st.grounded, lastSurface);
    if (st.mode === 'drive') vehicle.update(st.autoSpeed);
  }

  return {
    start, update, playUI,
    get ready() { return ready; },
    get context() { return ctx; },
    get surface() { return lastSurface; },
    zoneAt, surfaceAt,
    enterAuto(mesh) { if (ready) vehicle.start(mesh); },
    exitAuto() { if (ready) vehicle.stop(); },
    horn() { if (ready) vehicle.horn(); },
    land() { if (ready && lastSurface) steps.land(lastSurface); },
    get volume() { return prefs.volume; },
    get muted() { return prefs.muted; },
    setVolume(v) { prefs.volume = Math.min(1, Math.max(0, v)); if (prefs.volume > 0) prefs.muted = false; savePrefs(prefs); applyVolume(); },
    toggleMute() { prefs.muted = !prefs.muted; savePrefs(prefs); applyVolume(); return prefs.muted; },
  };
}
