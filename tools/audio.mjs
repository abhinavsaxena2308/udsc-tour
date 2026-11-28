// Copy the chosen Kenney CC0 sounds into web/public/audio/ and write an MP3 fallback
// next to each Ogg (browsers without Ogg Vorbis load `${name}.mp3`).
//
//   npm run audio
//
// Sources (extract each zip under data/kenney_src/, which is git-ignored):
//   https://kenney.nl/assets/impact-sounds     -> data/kenney_src/impact/
//   https://kenney.nl/assets/interface-sounds  -> data/kenney_src/interface/
//
// Ambiences, the auto-rickshaw engine, the horn and the music are synthesised at runtime
// (web/audio/), so they cost no download.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OggVorbisDecoder } from '@wasm-audio-decoders/ogg-vorbis';
import { Mp3Encoder } from '@breezystack/lamejs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const K = path.join(ROOT, 'data', 'kenney_src');
const OUT = path.join(ROOT, 'web', 'public', 'audio');   // served as-is by Vite and server.js

// output name -> source file
export const SOUNDS = {
  ...Object.fromEntries([0, 1, 2, 3, 4].flatMap((i) => [
    [`step_hard_${i}`, `impact/Audio/footstep_concrete_00${i}.ogg`],
    [`step_grass_${i}`, `impact/Audio/footstep_grass_00${i}.ogg`],
  ])),
  ui_click: 'interface/Audio/click_002.ogg',
  ui_hover: 'interface/Audio/select_001.ogg',
  ui_open: 'interface/Audio/open_002.ogg',
  ui_close: 'interface/Audio/close_002.ogg',
  ui_teleport: 'interface/Audio/maximize_006.ogg',
  ui_switch: 'interface/Audio/switch_002.ogg',
  ui_confirm: 'interface/Audio/confirmation_001.ogg',
};

fs.mkdirSync(OUT, { recursive: true });
const decoder = new OggVorbisDecoder();
await decoder.ready;
let oggBytes = 0, mp3Bytes = 0;

for (const [name, rel] of Object.entries(SOUNDS)) {
  const src = path.join(K, rel);
  if (!fs.existsSync(src)) { console.error('missing', src); process.exit(1); }
  const ogg = fs.readFileSync(src);
  fs.writeFileSync(path.join(OUT, name + '.ogg'), ogg);
  oggBytes += ogg.length;

  await decoder.reset();
  const { channelData, sampleRate } = await decoder.decodeFile(new Uint8Array(ogg));
  // mono 64 kbps is plenty for short one-shots
  const mono = channelData.length > 1 ? channelData[0].map((v, i) => (v + channelData[1][i]) / 2) : channelData[0];
  const pcm = new Int16Array(mono.length);
  for (let i = 0; i < mono.length; i++) pcm[i] = Math.max(-1, Math.min(1, mono[i])) * 32767;
  const enc = new Mp3Encoder(1, sampleRate, 64);
  const parts = [];
  for (let i = 0; i < pcm.length; i += 1152) parts.push(enc.encodeBuffer(pcm.subarray(i, i + 1152)));
  parts.push(enc.flush());
  const mp3 = Buffer.concat(parts.map((p) => Buffer.from(p)));
  fs.writeFileSync(path.join(OUT, name + '.mp3'), mp3);
  mp3Bytes += mp3.length;
}
decoder.free();
console.log(`${Object.keys(SOUNDS).length} sounds  ogg ${oggBytes} bytes  mp3 ${mp3Bytes} bytes`);
