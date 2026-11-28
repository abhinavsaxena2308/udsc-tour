// Vegetation: ~10k real tree positions (scene.json, from the canopy-height map) drawn with
// Kenney's CC0 Nature Kit models, all in ONE BatchedMesh (one draw call, per-tree culling).
//
// trees.glb (tools/trees_pack.mjs) holds one unit-height mesh per model with COLOR_0:
// rgb = base colour, a = 1 on foliage / 0 on bark. Only foliage takes the per-tree tint.
import * as THREE from 'three';
import { patchMaterial, CATEGORY } from '../render/gbuffer.js';

// scene.json stores tree scale relative to the old Blender prototypes; these are their
// heights at scale 1 (TOP in tools/convert.py), so height in metres = scale * TOP[kind]
const OLD_TOP = [7.2, 9.4, 7.4];

const BROAD = ['tree_default', 'tree_oak', 'tree_detailed', 'tree_fat', 'tree_thin'];
const BIG = ['tree_plateau', 'tree_oak', 'tree_detailed', 'tree_thin'];
const COLUMN = ['tree_tall', 'tree_simple'];
const PALMS = ['tree_palmTall', 'tree_palmBend'];
const BUSHES = ['plant_bush', 'plant_bushLarge', 'plant_bushDetailed'];

function hash(x, z, k = 0) {
  const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
}
const pick = (list, h) => list[Math.min(list.length - 1, Math.floor(h * list.length))];

/** Model and height (m) for one scene.json tree [x, y, scale, kind]. */
export function pickTree(t) {
  const [x, y, s, kind] = t;
  const height = s * OLD_TOP[kind];
  const h = hash(x, y);
  let name;
  if (kind === 1) name = pick(COLUMN, h);                       // narrow, ashoka-like
  else if (height >= 13) name = pick(BIG, h);                   // the big old canopies
  else if (height < 11 && hash(x, y, 3) < 0.06) name = pick(PALMS, h);
  else name = pick(BROAD, h);
  return { name, height };
}

/**
 * @param {object} p
 * @param {import('three/addons/loaders/GLTFLoader.js').GLTF} p.gltf  trees.glb
 * @param {number[][]} p.trees   scene.json trees  [x, y(north), scale, kind]
 * @param {number[][]} p.bushes  scene.json bushes [x, y(north), scale]
 * @param {boolean} p.gbuffer    patch the material for the post-processing G-buffer
 */
export function buildVegetation({ gltf, trees, bushes, gbuffer }) {
  const geoms = {};
  gltf.scene.traverse((o) => { if (o.isMesh) geoms[o.name] = o.geometry; });

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  // tint only foliage: the batch colour is mixed in by COLOR_0.a (1 = leaves, 0 = bark)
  material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', `
	vColor = vec4( 1.0 );
	#ifdef USE_COLOR_ALPHA
		vColor.rgb = color.rgb;
		#ifdef USE_BATCHING_COLOR
			vColor.rgb *= mix( vec3( 1.0 ), getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb, color.a );
		#endif
	#endif`);
  };
  material.customProgramCacheKey = () => 'veg-foliage-tint';
  if (gbuffer) patchMaterial(material, CATEGORY.veg, { id: 'batch' });

  const names = Object.keys(geoms);
  let verts = 0, idx = 0;
  for (const n of names) { verts += geoms[n].attributes.position.count; idx += geoms[n].index.count; }
  const mesh = new THREE.BatchedMesh(trees.length + bushes.length, verts, idx, material);
  mesh.name = 'vegetation';
  mesh.sortObjects = false;          // opaque: no per-frame depth sort of 10k instances
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const gid = {};
  for (const n of names) gid[n] = mesh.addGeometry(geoms[n]);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  const counts = {};
  const place = (name, x, y, height, widen, hue, sat, light) => {
    const id = mesh.addInstance(gid[name]);
    q.setFromAxisAngle(up, hash(x, y, 7) * Math.PI * 2);
    p.set(x, 0, -y);
    sc.set(height * widen, height, height * widen);
    mesh.setMatrixAt(id, m4.compose(p, q, sc));
    mesh.setColorAt(id, col.setHSL(hue, sat, light));
    counts[name] = (counts[name] || 0) + 1;
  };

  for (const t of trees) {
    const { name, height } = pickTree(t);
    const h = hash(t[0], t[1], 11);
    const widen = 0.85 + 0.3 * hash(t[0], t[1], 5);
    if (PALMS.includes(name)) place(name, t[0], t[1], height, widen, 0.2 + 0.03 * h, 0.5, 0.3);
    else place(name, t[0], t[1], height, widen, 0.24 + 0.08 * h, 0.48 + 0.15 * h, height >= 13 ? 0.2 : 0.24 + 0.04 * h);
  }
  for (const b of bushes) {
    const h = hash(b[0], b[1], 13);
    // the old bush prototype stood ~0.9 m tall at scale 1
    place(pick(BUSHES, h), b[0], b[1], 0.9 * b[2], 1.0, 0.26 + 0.06 * h, 0.5, 0.25);
  }
  return { mesh, counts };
}
