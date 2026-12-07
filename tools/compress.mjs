// Asset compression step. Run after Blender:   npm run compress
//
//   web/assets/campus.glb       Draco (from Blender) kept; embedded PNG facades -> KTX2 ETC1S
//   data/char_src/mixamo.glb  -> web/assets/char/anims.glb    skeleton + every clip, Meshopt
//     (built by tools/mixamo.mjs from Mixamo FBX; without it, Soldier.glb's Idle/Walk/Run are used)
//   data/char_src/student.glb -> web/assets/char/student.glb  pruned, textures <=512px KTX2, Draco
//
// Idempotent: campus textures that are already KTX2 are left alone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression, KHRTextureBasisu, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune, dedup, resample, weld, meshopt } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = (...p) => path.join(ROOT, 'web', 'assets', ...p);
const SRC = (...p) => path.join(ROOT, 'data', 'char_src', ...p);

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });

const imageDecoder = async (buf) => {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};

// Colour textures: ETC1S (small, fine for low-frequency albedo/facades).
// Normal maps: UASTC + Zstd (ETC1S smears normals). Everything else: linear ETC1S.
const KTX_COLOR = { isUASTC: false, qualityLevel: 160, compressionLevel: 2, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, generateMipmap: true, imageDecoder };
const KTX_LINEAR = { ...KTX_COLOR, isPerceptual: false, isSetKTX2SRGBTransferFunc: false };
// For a small third-person character the subtle cloth normals survive ETC1S fine, and
// UASTC would make the character's textures ~4x larger than the source JPEGs.
const KTX_NORMAL_ETC1S = { ...KTX_LINEAR, isNormalMap: true, qualityLevel: 128 };
const KTX_NORMAL = { isUASTC: true, needSupercompression: true, uastcLDRQualityLevel: 1, isNormalMap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, generateMipmap: true, imageDecoder };

function slotsOf(doc) {
  const slot = new Map();   // texture -> 'color' | 'normal' | 'linear'
  for (const m of doc.getRoot().listMaterials()) {
    const set = (t, k) => t && !slot.has(t) && slot.set(t, k);
    set(m.getNormalTexture(), 'normal');
    set(m.getBaseColorTexture(), 'color');
    set(m.getEmissiveTexture(), 'color');
    set(m.getMetallicRoughnessTexture(), 'linear');
    set(m.getOcclusionTexture(), 'linear');
  }
  return slot;
}

async function toKTX2(doc, maxSize, etc1sNormals = false) {
  const slots = slotsOf(doc);
  let before = 0, after = 0;
  for (const tex of doc.getRoot().listTextures()) {
    if (tex.getMimeType() === 'image/ktx2') continue;
    let img = tex.getImage();
    before += img.byteLength;
    const meta = await sharp(img).metadata();
    const kind = slots.get(tex) || 'color';
    // detail maps (normal / roughness) only need half the colour resolution
    const lim = maxSize && (kind === 'color' ? maxSize : maxSize / 2);
    if (lim && Math.max(meta.width, meta.height) > lim) {
      img = new Uint8Array(await sharp(img).resize(lim, lim, { fit: 'inside' }).png().toBuffer());
    }
    const opts = kind === 'normal' ? (etc1sNormals ? KTX_NORMAL_ETC1S : KTX_NORMAL) : kind === 'linear' ? KTX_LINEAR : KTX_COLOR;
    const out = await encodeToKTX2(img, opts);
    after += out.byteLength;
    tex.setImage(out).setMimeType('image/ktx2');
    if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.(png|jpe?g|webp)$/i, '.ktx2'));
  }
  if (after) doc.createExtension(KHRTextureBasisu).setRequired(true);
  return [before, after];
}

function useDraco(doc) {
  // same quantisation as the Blender export (see build_map.py), so re-encoding is lossless in practice
  doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
    method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
    encodeSpeed: 3, decodeSpeed: 5,
    quantizationBits: { POSITION: 16, NORMAL: 8, TEX_COORD: 14, COLOR: 8, GENERIC: 12 },
  });
}

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
const size = (f) => fs.statSync(f).size;

// `npm run compress -- anims` (or campus / student) rebuilds only those parts
const ONLY = process.argv.slice(2);
const want = (part) => !ONLY.length || ONLY.includes(part);

// ---------------------------------------------------------------- campus.glb
if (want('campus')) {
  const f = A('campus.glb');
  const b0 = size(f);
  const doc = await io.read(f);
  const [tb, ta] = await toKTX2(doc);
  useDraco(doc);
  await io.write(f, doc);
  console.log(`campus.glb   ${kb(b0)} -> ${kb(size(f))}   (textures ${kb(tb)} -> ${kb(ta)})`);
}

// ---------------------------------------------------------------- anims.glb (Mixamo clips, or Soldier)
if (want('anims')) {
  const mixamo = fs.existsSync(SRC('mixamo.glb'));
  const src = SRC(mixamo ? 'mixamo.glb' : 'Soldier.glb');
  const doc = await io.read(src);
  const root = doc.getRoot();
  if (!mixamo) for (const a of root.listAnimations()) if (!['Idle', 'Walk', 'Run'].includes(a.getName())) a.dispose();
  // keep the skeleton (the skin marks its joints as bones for the loader), drop everything visual
  for (const n of root.listNodes()) n.setMesh(null);
  // finger and end-bone tracks barely move in these clips; dropping them halves the file
  const FINGER = /(Thumb|Index|Middle|Ring|Pinky)\d|_End$/;
  for (const a of root.listAnimations()) {
    for (const ch of a.listChannels()) {
      if (FINGER.test(ch.getTargetNode()?.getName() || '')) { ch.getSampler()?.dispose(); ch.dispose(); }
    }
  }
  for (const m of root.listMeshes()) m.dispose();
  for (const m of root.listMaterials()) m.dispose();
  for (const t of root.listTextures()) t.dispose();
  await doc.transform(resample({ tolerance: 1e-3 }), prune({ keepLeaves: true }), dedup());
  // Meshopt + quantised animation tracks (KHR_mesh_quantization / meshopt filters)
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const out = A('char', 'anims.glb');
  await io.write(out, doc);
  console.log(`anims.glb    ${kb(size(src))} (${path.basename(src)}) -> ${kb(size(out))}   clips: ${root.listAnimations().map((a) => a.getName()).join(', ')}`);
}

// ---------------------------------------------------------------- student.glb
if (want('student')) {
  const src = SRC('student.glb');
  const doc = await io.read(src);
  const root = doc.getRoot();
  // the fedora and moustache are hidden at runtime anyway (see main.js HIDE_PARTS)
  for (const n of root.listNodes()) {
    if (['Wolf3D_Headwear', 'Wolf3D_Beard'].includes(n.getName())) n.dispose();
  }
  await doc.transform(prune(), dedup(), weld());
  const [tb, ta] = await toKTX2(doc, 512, true);
  useDraco(doc);
  const out = A('char', 'student.glb');
  await io.write(out, doc);
  console.log(`student.glb  ${kb(size(src))} -> ${kb(size(out))}   (textures ${kb(tb)} -> ${kb(ta)})`);
}

// Soldier.glb is no longer shipped; the source copy lives in data/char_src/
if (fs.existsSync(A('char', 'Soldier.glb'))) {
  fs.unlinkSync(A('char', 'Soldier.glb'));
  console.log('removed web/assets/char/Soldier.glb (source kept in data/char_src/)');
}
