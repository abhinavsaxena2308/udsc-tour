// Background music, synthesised: slow pads and sparse plucked notes in a Yaman-flavoured
// D scale (D E F# G# A B C#), with a feedback delay for space. Nothing to download; the
// "mobile" variant simply uses fewer voices.
import { gain, filter, tone, rand } from './synth.js';

const ROOT = 146.83;                         // D3
const SCALE = [0, 2, 4, 6, 7, 9, 11];        // semitones: Sa Re Ga Ma(tivra) Pa Dha Ni
const CHORDS = [[0, 4, 7], [5, 9, 12], [3, 7, 10], [4, 7, 11]];   // scale-degree triads
const hz = (deg, oct = 0) => ROOT * 2 ** ((SCALE[((deg % 7) + 7) % 7] + 12 * (oct + Math.floor(deg / 7))) / 12);

export function createMusic(ctx, out, { lite = false } = {}) {
  const bus = gain(ctx, 1);
  const lpf = filter(ctx, 'lowpass', 2400, 0.5);
  // feedback delay = cheap reverb
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.42;
  const fb = gain(ctx, 0.38), wet = gain(ctx, 0.35);
  bus.connect(lpf).connect(out);
  lpf.connect(delay); delay.connect(fb).connect(delay); delay.connect(wet).connect(out);

  let nextBar = ctx.currentTime + 0.5, bar = 0, nextPluck = ctx.currentTime + 2;
  const BAR = 6.4;   // seconds per chord

  function update() {
    const now = ctx.currentTime;
    // schedule ~2 s ahead
    while (nextBar < now + 2) {
      const chord = CHORDS[bar % CHORDS.length];
      for (const deg of lite ? chord.slice(0, 2) : chord) {
        for (const det of lite ? [0] : [-6, 6]) {
          tone(ctx, bus, { type: 'triangle', freq: hz(deg), detune: det, t: nextBar, peak: 0.028, attack: 2.2, hold: BAR - 3.2, release: 2.6 });
        }
      }
      tone(ctx, bus, { type: 'sine', freq: hz(chord[0], -1), t: nextBar, peak: 0.04, attack: 1.5, hold: BAR - 2, release: 2.5 });
      nextBar += BAR;
      bar++;
    }
    while (nextPluck < now + 2) {
      // a short phrase walking the scale, like a lazy santoor line
      const start = Math.floor(rand(0, 7)), n = Math.floor(rand(2, 5));
      for (let i = 0; i < n; i++) {
        const deg = start + (Math.random() < 0.7 ? i : -i);
        tone(ctx, bus, { type: 'triangle', freq: hz(deg, 1), t: nextPluck + i * 0.32, peak: 0.05, attack: 0.004, release: 1.1, glideTo: hz(deg, 1) * 0.995 });
      }
      nextPluck += rand(lite ? 6 : 3.5, lite ? 12 : 8);
    }
  }
  return { update, out: bus };
}
