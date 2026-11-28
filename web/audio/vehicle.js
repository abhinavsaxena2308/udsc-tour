// Auto-rickshaw sound: a synthesised two-stroke "putt-putt" engine whose pitch follows the
// speed, a start / stop transition, and the horn. The engine is a THREE.PositionalAudio on
// the auto mesh, so it sits in the world with the listener on the camera.
import * as THREE from 'three';
import { gain, filter, chain, tone } from './synth.js';

const IDLE_HZ = 26;

export function createVehicleSound(ctx, listener, sfxOut) {
  let engine = null;   // { osc, sub, am, lpf, out, positional }
  let target = null;

  function start(mesh) {
    stop(true);
    const t = ctx.currentTime;
    const osc = ctx.createOscillator(); osc.type = 'sawtooth';
    const sub = ctx.createOscillator(); sub.type = 'square';
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(2.5 * x); }
    shaper.curve = curve;
    const lpf = filter(ctx, 'lowpass', 700, 1.2);
    const am = gain(ctx, 0.6);          // amplitude chopped at the firing rate = the putt-putt
    const out = gain(ctx, 0.0001);
    const mix = gain(ctx, 0.5);
    osc.connect(mix); sub.connect(gain(ctx, 0.6)).connect(mix);
    chain(mix, shaper, lpf, am, out);
    const chop = ctx.createOscillator(); chop.type = 'square';
    const chopDepth = gain(ctx, 0.4);
    chop.connect(chopDepth).connect(am.gain);
    // crank: sputter up from a low firing rate
    for (const o of [osc, chop]) {
      o.frequency.setValueAtTime(8, t);
      o.frequency.exponentialRampToValueAtTime(IDLE_HZ * 1.4, t + 0.5);
      o.frequency.exponentialRampToValueAtTime(IDLE_HZ, t + 1.1);
    }
    sub.frequency.setValueAtTime(4, t);
    sub.frequency.exponentialRampToValueAtTime(IDLE_HZ / 2, t + 1.1);
    out.gain.exponentialRampToValueAtTime(0.5, t + 0.3);
    out.gain.setTargetAtTime(0.32, t + 0.6, 0.3);
    osc.start(t); sub.start(t); chop.start(t);

    const positional = new THREE.PositionalAudio(listener);
    positional.setNodeSource(out);
    positional.setRefDistance(4);
    positional.setRolloffFactor(1.2);
    positional.position.set(0, 0.8, 1.0);
    mesh.add(positional);
    engine = { osc, sub, chop, lpf, out, positional, mesh };
    target = mesh;
  }

  function update(speed) {
    if (!engine) return;
    const t = ctx.currentTime, s = Math.abs(speed);
    const f = IDLE_HZ + s * 5.2;
    engine.osc.frequency.setTargetAtTime(f, t, 0.12);
    engine.chop.frequency.setTargetAtTime(f, t, 0.12);
    engine.sub.frequency.setTargetAtTime(f / 2, t, 0.12);
    engine.lpf.frequency.setTargetAtTime(650 + s * 90, t, 0.15);
    engine.out.gain.setTargetAtTime(0.3 + Math.min(0.25, s * 0.02), t, 0.2);
  }

  function stop(now = false) {
    if (!engine) return;
    const e = engine, t = ctx.currentTime, tail = now ? 0.05 : 0.7;
    // stall: the firing rate drops and the engine dies
    for (const o of [e.osc, e.chop]) o.frequency.setTargetAtTime(7, t, tail / 3);
    e.out.gain.setTargetAtTime(0.0001, t, tail / 3);
    for (const o of [e.osc, e.sub, e.chop]) o.stop(t + tail + 0.1);
    setTimeout(() => { e.mesh.remove(e.positional); e.out.disconnect(); }, (tail + 0.2) * 1000);
    engine = null;
    target = null;
  }

  function horn() {
    // the classic double "pom-pom": two detuned squares through a nasal band-pass
    const t = ctx.currentTime;
    const band = filter(ctx, 'bandpass', 1100, 1.5);
    const g = gain(ctx, 1.0);
    chain(band, g, sfxOut);
    for (const [dt, len] of [[0, 0.14], [0.2, 0.26]]) {
      tone(ctx, band, { type: 'square', freq: 415, t: t + dt, peak: 0.22, attack: 0.008, hold: len, release: 0.05 });
      tone(ctx, band, { type: 'square', freq: 523, t: t + dt, peak: 0.16, attack: 0.008, hold: len, release: 0.05 });
    }
    setTimeout(() => g.disconnect(), 1000);
  }

  return { start, update, stop, horn, get running() { return !!engine; }, get mesh() { return target; } };
}
