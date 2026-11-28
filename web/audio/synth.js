// Small WebAudio building blocks for the synthesised sounds (ambiences, engine, horn, music).

/** Mono white-noise buffer, looped by the beds. */
export function noiseBuffer(ctx, seconds = 4) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** A looping noise source starting at a random offset (so beds never phase together). */
export function noiseSource(ctx, buf, rate = 1) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.playbackRate.value = rate;
  s.start(0, Math.random() * buf.duration);
  return s;
}

export function filter(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

export function gain(ctx, value = 1) {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

/** Connect a chain of nodes left to right; returns the last one. */
export function chain(...nodes) {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return nodes[nodes.length - 1];
}

/** An LFO that wiggles `param` by ±depth around its current value. */
export function lfo(ctx, param, rate, depth, type = 'sine') {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = rate;
  const g = gain(ctx, depth);
  o.connect(g).connect(param);
  o.start();
  return o;
}

/** Attack / hold / release envelope on a gain param. */
export function envelope(param, t, peak, attack, hold, release) {
  param.cancelScheduledValues(t);
  param.setValueAtTime(0.0001, t);
  param.exponentialRampToValueAtTime(peak, t + attack);
  param.setValueAtTime(peak, t + attack + hold);
  param.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  return t + attack + hold + release;
}

/** One-shot oscillator voice with an envelope; cleans itself up. */
export function tone(ctx, dest, { type = 'sine', freq, t = ctx.currentTime, peak = 0.2, attack = 0.005, hold = 0, release = 0.2, glideTo = null, detune = 0 }) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.detune.value = detune;
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + attack + hold + release);
  const g = gain(ctx, 0);
  o.connect(g).connect(dest);
  const end = envelope(g.gain, t, peak, attack, hold, release);
  o.start(t);
  o.stop(end + 0.05);
  o.onended = () => g.disconnect();
  return o;
}

/** One-shot filtered noise burst (page flips, whooshes, clinks' body). */
export function burst(ctx, dest, buf, { t = ctx.currentTime, type = 'bandpass', freq = 2000, q = 1, peak = 0.2, attack = 0.01, hold = 0, release = 0.2, sweepTo = null }) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  const f = filter(ctx, type, freq, q);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + hold + release);
  const g = gain(ctx, 0);
  chain(s, f, g, dest);
  const end = envelope(g.gain, t, peak, attack, hold, release);
  s.start(t, Math.random() * (buf.duration - 1));
  s.stop(end + 0.05);
  s.onended = () => g.disconnect();
}

export const rand = (a, b) => a + Math.random() * (b - a);
