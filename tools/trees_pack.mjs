// Pack Kenney "Nature Kit" trees and bushes (CC0) into web/assets/trees.glb.
//
//   npm run trees
//
// Source: https://kenney.nl/assets/nature-kit  -> extract the zip into data/kenney_src/extracted/
// (data/kenney_src/ is git-ignored; the pack is CC0, so the output may be committed.)
//
// Every model becomes ONE mesh with ONE primitive so the runtime can put all of them in a
// single BatchedMesh (one draw call for ~10k trees):
//   - all parts are baked into world space and merged
//   - normalised: base at y = 0, centred on its bounding box in x/z, height = 1 (runtime scale = metres)
//   - COLOR_0 (vec4, linear): rgb = base colour, a = 1 for foliage / 0 for bark
//     (the runtime tints only foliage with the per-instance colour)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data', 'kenney_src', 'extracted', 'Models', 'GLTF format');
const OUT = path.join(ROOT, 'web', 'assets', 'trees.glb');

// broad-leaf shade trees (neem / peepal / jamun read), columnar (ashoka), umbrella crowns
// (rain tree / gulmohar read), palms, and three bushes
export const PROTOS = [
  'tree_default', 'tree_oak', 'tree_detailed', 'tree_fat', 'tree_thin', 'tree_plateau',
  'tree_tall', 'tree_simple', 'tree_palmTall', 'tree_palmBend',
  'plant_bush', 'plant_bushLarge', 'plant_bushDetailed',
];

const BARK = [0.38, 0.26, 0.17];                     // sRGB, converted to linear below
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const BARK_LIN = BARK.map(toLinear);

function transform(m, x, y, z) {   // column-major 4x4
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}
function transformDir(m, x, y, z) {
  const v = [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
  const l = Math.hypot(...v) || 1;
  return v.map((c) => c / l);
}

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });

if (!fs.existsSync(SRC_DIR)) {
  console.error(`missing ${SRC_DIR}\nDownload the Nature Kit from https://kenney.nl/assets/nature-kit and extract it to data/kenney_src/extracted/`);
  process.exit(1);
}

const out = new Document();
const buffer = out.createBuffer();
const material = out.createMaterial('vegetation').setRoughnessFactor(0.9).setMetallicFactor(0);
const scene = out.createScene('trees');
out.getRoot().setDefaultScene(scene);

for (const name of PROTOS) {
  const doc = await io.read(path.join(SRC_DIR, name + '.glb'));
  const pos = [], nrm = [], col = [], idx = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const wm = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), I = prim.getIndices();
      const mat = prim.getMaterial();
      const mname = mat?.getName() || '';
      const foliage = !/bark|wood/i.test(mname);
      const rgba = foliage ? [1, 1, 1, 1] : [...BARK_LIN, 0];
      const base = pos.length / 3;
      const e = [0, 0, 0];
      for (let i = 0; i < P.getCount(); i++) {
        P.getElement(i, e); pos.push(...transform(wm, ...e));
        if (N) { N.getElement(i, e); nrm.push(...transformDir(wm, ...e)); } else nrm.push(0, 1, 0);
        col.push(...rgba);
      }
      const n = I ? I.getCount() : P.getCount();
      for (let i = 0; i < n; i++) idx.push(base + (I ? I.getScalar(i) : i));
    }
  }
  // normalise to unit height, base on the ground, centred in x/z
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
    minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
    minZ = Math.min(minZ, pos[i + 2]); maxZ = Math.max(maxZ, pos[i + 2]);
  }
  const h = maxY - minY, cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - cx) / h; pos[i + 1] = (pos[i + 1] - minY) / h; pos[i + 2] = (pos[i + 2] - cz) / h;
  }
  const prim = out.createPrimitive()
    .setAttribute('POSITION', out.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer))
    .setAttribute('NORMAL', out.createAccessor().setType('VEC3').setArray(new Float32Array(nrm)).setBuffer(buffer))
    .setAttribute('COLOR_0', out.createAccessor().setType('VEC4').setArray(new Float32Array(col)).setBuffer(buffer))
    .setIndices(out.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buffer))
    .setMaterial(material);
  const node = out.createNode(name).setMesh(out.createMesh(name).addPrimitive(prim));
  // width / height ratio, handy for picking trunk collision radii later
  node.setExtras({ aspect: +(Math.max(maxX - minX, maxZ - minZ) / h).toFixed(3) });
  scene.addChild(node);
  console.log(`${name.padEnd(20)} ${String(idx.length / 3).padStart(4)} tris  aspect ${node.getExtras().aspect}`);
}

out.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
  method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
  quantizationBits: { POSITION: 12, NORMAL: 8, COLOR: 8, GENERIC: 12 },   // unit-size models: 12 bits = 0.25 mm per metre
});
await io.write(OUT, out);
console.log(`wrote ${path.relative(ROOT, OUT)}  ${fs.statSync(OUT).size} bytes, ${PROTOS.length} models`);
