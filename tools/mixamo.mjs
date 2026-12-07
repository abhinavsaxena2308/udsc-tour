// Mixamo FBX clips -> one GLB of skeleton + named animations, without Blender.
//
//   node tools/mixamo.mjs        (npm run mixamo)
//   data/char_src/mixamo/*.fbx  ->  data/char_src/mixamo.glb  ->  (npm run compress) web/assets/char/anims.glb
//
// Each file's clip is named after the file: Jog.fbx -> "Jog". One file must be downloaded
// "With Skin" (any one; Idle is a good choice): its skinned mesh is what marks the joints as
// bones for three's GLTFLoader, which the retargeting in main.js needs. The rest can be
// "Without Skin". Download as FBX Binary, 30 fps, and tick "In Place" where Mixamo offers it:
// the game moves the player, the clips must not.
//
// Uses three's own FBXLoader + GLTFExporter in Node (both already in node_modules).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.join(ROOT, 'data', 'char_src', 'mixamo');
const OUT = path.join(ROOT, 'data', 'char_src', 'mixamo.glb');

// GLTFExporter turns its Blob into an ArrayBuffer with FileReader, which Node lacks
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then((b) => { this.result = b; this.onloadend?.(); }); }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((b) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(b).toString('base64')}`;
      this.onloadend?.();
    });
  }
};

if (!fs.existsSync(SRC)) { console.error(`put the Mixamo .fbx files in ${path.relative(ROOT, SRC)}/`); process.exit(1); }
const files = fs.readdirSync(SRC).filter((f) => f.toLowerCase().endsWith('.fbx')).sort();
if (!files.length) { console.error(`no .fbx files in ${path.relative(ROOT, SRC)}/`); process.exit(1); }

// Some Mixamo characters export as mixamorig1: / mixamorig2: (sanitised to mixamorig1Hips ...);
// the game's retargeting expects plain mixamorigHips
const normal = (n) => n.replace(/^mixamorig\d*:?/, 'mixamorig');

const loader = new FBXLoader();
let base = null;
const clips = [];
for (const f of files) {
  const buf = fs.readFileSync(path.join(SRC, f));
  const obj = loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  let skinned = false;
  obj.traverse((o) => { if (o.isSkinnedMesh) skinned = true; });
  // Mixamo files can hold an empty extra take next to the real one: use the fullest
  const clip = obj.animations.reduce((best, c) => (!best || c.tracks.length > best.tracks.length ? c : best), null);
  const name = path.basename(f, path.extname(f));
  if (!clip) { console.warn(`  ${f}: no animation, skipped`); continue; }
  clip.name = name;
  for (const t of clip.tracks) t.name = normal(t.name);
  obj.traverse((o) => { o.name = normal(o.name); });
  clips.push(clip);
  if (skinned && !base) base = obj;
  console.log(`  ${f.padEnd(24)} ${clip.duration.toFixed(2)} s  ${clip.tracks.length} tracks${skinned ? '  (skin)' : ''}`);
}
if (!base) {
  console.error('none of the files has a skin: download one of them (e.g. Idle) "With Skin" and run again');
  process.exit(1);
}

// FBX from Mixamo is in centimetres; the GLB is in metres like the rest of the tour
const scene = new THREE.Scene();
base.scale.multiplyScalar(0.01);
// Mixamo rigs face +z; the Soldier rig the game was built on faces -z. Retargeting works in
// world space, so without this turn every clip plays on a body facing backwards (moonwalking)
base.rotation.y = Math.PI;
scene.add(base);
// keep the GLB small: the material is never shown (compress.mjs drops meshes and keeps the skin)
base.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshStandardMaterial(); });

const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips, onlyVisible: false });
fs.writeFileSync(OUT, Buffer.from(glb));
console.log(`${path.relative(ROOT, OUT)}  ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB   clips: ${clips.map((c) => c.name).join(', ')}`);
