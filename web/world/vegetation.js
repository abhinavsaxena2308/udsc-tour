// Vegetation: the real tree positions (scene.json, from the canopy-height map) drawn with
// models generated at startup (kikar.js for the Ridge woodland, streetTrees.js for neem,
// ashoka, peepal and gulmohar), plus Kenney's CC0 bushes, all in ONE BatchedMesh (one draw
// call, per-tree culling).
//
// Every model is unit height with COLOR_0: rgb = base colour / shade, a = 1 on foliage / 0
// on bark. Only foliage takes the per-tree tint. trees.glb (tools/trees_pack.mjs) now only
// supplies the bushes.
import * as THREE from 'three';
import { patchMaterial, CATEGORY, shared as gbShared } from '../render/gbuffer.js';
import { renderAtlas, createBillboards, LOD_GLSL } from './billboards.js';
import { kikarGeometry, KIKAR_WIDEN } from './kikar.js';
import { streetTreeGeometries, STREET } from './streetTrees.js';

// trees beyond LOD_FAR become billboards (cross-faded over LOD_BAND); bushes simply stop
// drawing beyond BUSH_FAR
export const LOD_FAR = 160, LOD_BAND = 20, BUSH_FAR = 120;

// scene.json stores tree scale relative to the old Blender prototypes; these are their
// heights at scale 1 (TOP in tools/convert.py), so height in metres = scale * TOP[kind].
// Kind 3 is kikar (kikar.js markKikar), whose scale is already the height in metres.
const OLD_TOP = [7.2, 9.4, 7.4, 1];

// planted avenue trees (streetTrees.js) in place of the Kenney low-poly models
const BROAD = STREET.neem;
const BIG = STREET.peepal;
const COLUMN = STREET.ashoka;
const UMBRELLA = STREET.gulmohar;
const BUSHES = ['plant_bush', 'plant_bushLarge', 'plant_bushDetailed'];
const KIKAR = ['tree_kikar0', 'tree_kikar1', 'tree_kikar2', 'tree_kikar3'];   // generated, kikar.js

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
  if (kind === 3) name = pick(KIKAR, h);                        // Ridge woodland
  else if (kind === 1) name = pick(COLUMN, h);                  // ashoka rows
  else if (height >= 13) name = pick(BIG, h);                   // the big old peepal / banyan
  else if (hash(x, y, 3) < 0.18) name = pick(UMBRELLA, h);      // gulmohar here and there
  else name = pick(BROAD, h);                                   // neem, the common avenue tree
  return { name, height };
}

/**
 * @param {object} p
 * @param {import('three/addons/loaders/GLTFLoader.js').GLTF} p.gltf  trees.glb
 * @param {number[][]} p.trees   scene.json trees  [x, y(north), scale, kind]
 * @param {number[][]} p.bushes  scene.json bushes [x, y(north), scale]
 * @param {boolean} p.gbuffer    patch the material for the post-processing G-buffer
 * @param {THREE.WebGLRenderer} p.renderer   renders the billboard atlas once
 */
export function buildVegetation({ gltf, trees, bushes, gbuffer, renderer }) {
  const geoms = {};
  // trees.glb now only supplies the bushes; every tree model is generated
  gltf.scene.traverse((o) => { if (o.isMesh && !o.name.startsWith('tree_')) geoms[o.name] = o.geometry; });
  Object.assign(geoms, streetTreeGeometries());
  KIKAR.forEach((n, i) => { geoms[n] = kikarGeometry(i + 1); });

  // one set of uniforms for every vegetation shader: a single update per frame drives the
  // wind and the LOD fade for all ~10k trees, near and far
  const uniforms = {
    uTime: { value: 0 }, uWind: { value: 0.018 },
    uLodFar: { value: LOD_FAR }, uLodBand: { value: LOD_BAND },
    uSunColor: { value: new THREE.Color() }, uHemiSky: { value: new THREE.Color() },
    uBark: { value: new THREE.Color(0.38, 0.26, 0.17).convertSRGBToLinear() },
    uHazeColor: gbShared.uAerialColor, uHazeDensity: gbShared.uAerialDensity,
  };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (sh) => {
    for (const k of ['uTime', 'uWind', 'uLodFar', 'uLodBand']) sh.uniforms[k] = uniforms[k];
    sh.vertexShader = 'uniform float uTime, uWind, uLodFar, uLodBand;\nvarying float vLodFade;\n' + sh.vertexShader
      // tint only foliage: the batch colour is mixed in by COLOR_0.a (1 = leaves, 0 = bark)
      .replace('#include <color_vertex>', `
	vColor = vec4( 1.0 );
	#ifdef USE_COLOR_ALPHA
		vColor.rgb = color.rgb;
		#ifdef USE_BATCHING_COLOR
			vColor.rgb *= mix( vec3( 1.0 ), getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb, color.a );
		#endif
	#endif`)
      // wind: foliage sways, more toward the top (the models are unit height)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	vLodFade = 1.0;
	#ifdef USE_BATCHING
		vec3 vegOrigin = batchingMatrix[3].xyz;
		float sway = ( sin( uTime * 1.3 + vegOrigin.x * 0.11 + vegOrigin.z * 0.13 ) + 0.4 * sin( uTime * 2.7 + vegOrigin.x * 0.3 ) ) * uWind;
		#ifdef USE_COLOR_ALPHA
			transformed.xz += vec2( sway, sway * 0.6 ) * transformed.y * transformed.y * color.a;
		#endif
		// 1 near -> 0 far, matching the billboards' fade
		vLodFade = 1.0 - clamp( ( distance( ( modelMatrix * vec4( vegOrigin, 1.0 ) ).xyz, cameraPosition ) - ( uLodFar - uLodBand ) ) / uLodBand, 0.0, 1.0 );
	#endif`);
    sh.fragmentShader = 'varying float vLodFade;\n' + LOD_GLSL + sh.fragmentShader.replace(/void main\(\)\s*\{/, (m) => `${m}
	if ( vegDither( gl_FragCoord.xy ) > vLodFade ) discard;`);
  };
  material.customProgramCacheKey = () => 'veg-tint-wind-lod';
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
  const rows = names.filter((n) => n.startsWith('tree_'));            // billboard atlas rows
  const items = [];                                                    // billboard instances
  const ids = [], px = [], pz = [], far = [];                         // per 3D instance, for LOD
  const place = (name, x, y, height, widen, hue, sat, light) => {
    const id = mesh.addInstance(gid[name]);
    const yaw = hash(x, y, 7) * Math.PI * 2;
    q.setFromAxisAngle(up, yaw);
    p.set(x, 0, -y);
    sc.set(height * widen, height, height * widen);
    mesh.setMatrixAt(id, m4.compose(p, q, sc));
    mesh.setColorAt(id, col.setHSL(hue, sat, light));
    counts[name] = (counts[name] || 0) + 1;
    const isTree = name.startsWith('tree_');
    ids.push(id); px.push(x); pz.push(-y); far.push(isTree ? LOD_FAR + 2 : BUSH_FAR);
    if (isTree) items.push({ x, z: -y, height, widen, yaw, row: rows.indexOf(name), color: col.clone() });
  };

  for (const t of trees) {
    const { name, height } = pickTree(t);
    const h = hash(t[0], t[1], 11);
    const widen = 0.85 + 0.3 * hash(t[0], t[1], 5);
    if (KIKAR.includes(name)) {
      // broad, open crown; light olive leaves, a touch grey in the dry season
      const kw = KIKAR_WIDEN[0] + (KIKAR_WIDEN[1] - KIKAR_WIDEN[0]) * hash(t[0], t[1], 5);
      place(name, t[0], t[1], height, kw, 0.2 + 0.05 * h, 0.4 + 0.12 * h, 0.33 + 0.05 * h);
    } else if (COLUMN.includes(name)) {
      place(name, t[0], t[1], height, 0.9 + 0.2 * h, 0.3 + 0.03 * h, 0.5, 0.17 + 0.03 * h);         // ashoka: deep glossy green
    } else if (BIG.includes(name)) {
      place(name, t[0], t[1], height, 1.05 + 0.25 * h, 0.26 + 0.04 * h, 0.42, 0.22 + 0.04 * h);     // peepal
    } else if (UMBRELLA.includes(name)) {
      place(name, t[0], t[1], height, 1.1 + 0.25 * h, 0.22 + 0.04 * h, 0.5, 0.3 + 0.04 * h);        // gulmohar: light, feathery
    } else {
      place(name, t[0], t[1], height, widen, 0.26 + 0.05 * h, 0.45 + 0.12 * h, 0.21 + 0.05 * h);    // neem
    }
  }
  for (const b of bushes) {
    const h = hash(b[0], b[1], 13);
    // the old bush prototype stood ~0.9 m tall at scale 1
    place(pick(BUSHES, h), b[0], b[1], 0.9 * b[2], 1.0, 0.26 + 0.06 * h, 0.5, 0.25);
  }
  const atlas = renderAtlas(renderer, geoms, rows);
  const billboards = createBillboards({ atlas, items, uniforms });
  if (gbuffer) patchMaterial(billboards.material, CATEGORY.veg, { id: 'instance', idOffset: 20000 });

  // CPU side of the LOD: stop drawing 3D instances beyond their distance (the GPU still
  // fades them out first). Re-evaluated only after the camera moves a few metres.
  const shown = new Uint8Array(ids.length).fill(1);
  let lx = Infinity, lz = Infinity, ly = Infinity, visible3D = ids.length;
  function updateLod(cam) {
    if (Math.hypot(cam.x - lx, cam.z - lz, cam.y - ly) < 4) return;
    lx = cam.x; lz = cam.z; ly = cam.y;
    const cy2 = cam.y * cam.y;
    visible3D = 0;
    for (let i = 0; i < ids.length; i++) {
      const dx = px[i] - cam.x, dz = pz[i] - cam.z;
      const on = dx * dx + dz * dz + cy2 < far[i] * far[i] ? 1 : 0;
      if (on !== shown[i]) { mesh.setVisibleAt(ids[i], !!on); shown[i] = on; }
      visible3D += on;
    }
  }

  /** Per frame: wind clock, LOD, and the live light colours for the billboards. */
  function update(dt, camPos, sun, hemi) {
    uniforms.uTime.value += dt;
    updateLod(camPos);
    uniforms.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
    uniforms.uHemiSky.value.copy(hemi.color).lerp(hemi.groundColor, 0.35).multiplyScalar(hemi.intensity);
  }

  /** Move the tree LOD distance (quality tiers; Infinity = always 3D). */
  function setLodDistance(d) {
    uniforms.uLodFar.value = d;
    for (let i = 0; i < far.length; i++) if (far[i] !== BUSH_FAR) far[i] = d + 2;
    lx = Infinity;   // force a re-evaluation
  }

  return { mesh, billboards, counts, update, uniforms, atlas, setLodDistance, get visible3D() { return visible3D; } };
}
