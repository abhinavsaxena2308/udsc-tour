import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Sky } from 'three/addons/objects/Sky.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { patchMaterial, patchSky, CATEGORY, shared as gbShared, categoryForMapMesh } from './render/gbuffer.js';
import { createPost } from './render/post.js';
import { createTimeOfDay } from './render/sky.js';
import { buildVegetation } from './world/vegetation.js';
import { createAudio } from './audio/controller.js';
import { flattenMaterials, softenNormals, createSkyEnvironment } from './render/materials.js';

// World axes: x = east, y = up, z = south (scene.json "y" north -> z = -y)
const GROUND = 0.28;
const HIDE_PARTS = ['Wolf3D_Headwear', 'Wolf3D_Beard'];   // the avatar ships with a fedora and moustache
// the avatar's suit is repainted as everyday clothes: hoodie, jeans, white sneakers
const RECOLOR = { Wolf3D_Outfit_Top: 0x2f7d6d, Wolf3D_Outfit_Bottom: 0x2a4a7b, Wolf3D_Outfit_Footwear: 0xe8e8e8 };
const CHAR_YAW = Math.PI;   // the model's front is -z; the game treats +z as forward
const $ = (id) => document.getElementById(id);
const canvas = $('view');
// ?q=low|mid|high picks the post-processing tier (Phase 4 will detect it from the device);
// ?post=0 renders straight to the screen like before, for comparisons and as a fallback.
const QS = new URLSearchParams(location.search);
// respect prefers-reduced-motion: no camera auto-rotate on the start screen
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TIER = ['low', 'mid', 'high'].includes(QS.get('q')) ? QS.get('q') : 'high';
const POST = QS.get('post') !== '0';

// with post-processing on, SMAA/FXAA replace the context's MSAA (the G-buffer is not multisampled)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !POST, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xc9d6e2, 250, 1500);
const camera = new THREE.PerspectiveCamera(62, 1, 0.5, 4000);

const sunDir = new THREE.Vector3(-0.55, 0.72, 0.42).normalize();
const sky = new Sky();
sky.scale.setScalar(20000);
Object.assign(sky.material.uniforms.turbidity, { value: 6 });
Object.assign(sky.material.uniforms.rayleigh, { value: 1.6 });
Object.assign(sky.material.uniforms.mieCoefficient, { value: 0.006 });
Object.assign(sky.material.uniforms.mieDirectionalG, { value: 0.8 });
sky.material.uniforms.sunPosition.value.copy(sunDir);
sky.material.fog = false;
if (POST) patchSky(sky.material);
scene.add(sky);

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x8a7f66, 1.5);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 3.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const SH = 95;
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 600 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.35;
scene.add(sun, sun.target);

let post = null;
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  post?.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- loading
const bar = document.querySelector('#bar i');
// Asset URLs are written as literal `new URL(..., import.meta.url)` so Vite copies
// (and fingerprints) them into dist/; under the no-build server they resolve as-is.
const URLS = {
  scene: new URL('./assets/scene.json', import.meta.url).href,
  campus: new URL('./assets/campus.glb', import.meta.url).href,
  trees: new URL('./assets/trees.glb', import.meta.url).href,   // Kenney Nature Kit (CC0), tools/trees_pack.mjs
  anims: new URL('./assets/char/anims.glb', import.meta.url).href,
  student: new URL('./assets/char/student.glb', import.meta.url).href,
};
// Geometry is Draco-compressed, textures are KTX2 (Basis), animations are Meshopt.
// three r187's loaders locate their own decoder files via import.meta.url, so Vite emits
// them into dist/ and the no-build server serves them from node_modules — no copies needed.
const draco = new DRACOLoader().setDecoderConfig({ type: 'wasm' });
const ktx2 = new KTX2Loader().detectSupport(renderer);
const loader = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
performance.mark('tour:load-start');
const [S, mapGltf, treesGltf, animGltf, charGltf] = await Promise.all([
  fetch(URLS.scene).then((r) => r.json()),
  loader.loadAsync(URLS.campus, (e) => { if (e.total) bar.style.width = (e.loaded / e.total * 80) + '%'; }),
  loader.loadAsync(URLS.trees),
  loader.loadAsync(URLS.anims),     // Idle / Walk / Run clips + skeleton only (stripped from Soldier.glb)
  loader.loadAsync(URLS.student),   // the visible character
]);
bar.style.width = '90%';
performance.mark('tour:assets-loaded');

const wallMeshes = [];
mapGltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const n = o.name;
  const tall = /^(buildings|roofs|parapets|water_tanks|boundary)/.test(n);
  o.castShadow = tall;
  o.receiveShadow = true;
  if (o.material.map) {
    o.material.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  }
  if (n.startsWith('buildings')) wallMeshes.push(o);
  if (n === 'area_water') { o.material.roughness = 0.08; o.material.metalness = 0.3; }
  if (POST) {
    const style = n.startsWith('buildings_') ? n.slice('buildings_'.length) : null;
    patchMaterial(o.material, categoryForMapMesh(n), {
      id: o.geometry.attributes._bid ? 'bid' : 'none',
      windows: style === 'glass' ? 'glass' : style && style !== 'shed' ? 'standard' : null,
    });
  }
});
scene.add(mapGltf.scene);
flattenMaterials(mapGltf.scene);

// ---------------------------------------------------------------- vegetation (one BatchedMesh)
function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }
const veg = buildVegetation({ gltf: treesGltf, trees: S.trees, bushes: S.bushes, gbuffer: POST, renderer });
scene.add(veg.mesh, veg.billboards);
performance.mark('tour:vegetation');

// ---------------------------------------------------------------- collision
const [BX0, BY0, BX1, BY1] = S.bounds;
const WORLD = { minX: BX0 + 6, maxX: BX1 - 6, minZ: -BY1 + 6, maxZ: -BY0 - 6 };
const CELL = 40;
const grid = new Map();
const ck = (i, j) => i * 100003 + j;
for (const b of S.buildings) {
  const pts = b.pts.map((p) => [p[0], -p[1]]);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  const poly = { pts, x0, x1, z0, z1 };
  for (let i = Math.floor((x0 - 3) / CELL); i <= Math.floor((x1 + 3) / CELL); i++)
    for (let j = Math.floor((z0 - 3) / CELL); j <= Math.floor((z1 + 3) / CELL); j++) {
      const k = ck(i, j);
      if (!grid.has(k)) grid.set(k, { polys: [], trunks: [] });
      grid.get(k).polys.push(poly);
    }
}
for (const t of S.trees) {
  const k = ck(Math.floor(t[0] / CELL), Math.floor(-t[1] / CELL));
  if (!grid.has(k)) grid.set(k, { polys: [], trunks: [] });
  grid.get(k).trunks.push([t[0], -t[1]]);
}
function blocked(x, z, r, trunks = true) {
  if (x < WORLD.minX || x > WORLD.maxX || z < WORLD.minZ || z > WORLD.maxZ) return true;
  const i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL);
  const cell = grid.get(ck(i0, j0));
  if (cell) {
    for (const p of cell.polys) {
      if (x < p.x0 - r || x > p.x1 + r || z < p.z0 - r || z > p.z1 + r) continue;
      const pts = p.pts;
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, zi] = pts[i], [xj, zj] = pts[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
        const dx = xj - xi, dz = zj - zi, l2 = dx * dx + dz * dz;
        const t = l2 ? Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / l2)) : 0;
        if (Math.hypot(x - xi - t * dx, z - zi - t * dz) < r) return true;
      }
      if (inside) return true;
    }
  }
  if (trunks) {
    // trunks can sit just across a cell border
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const c = grid.get(ck(i0 + di, j0 + dj));
      if (!c) continue;
      for (const t of c.trunks) if (Math.hypot(x - t[0], z - t[1]) < r + 0.3) return true;
    }
  }
  return false;
}
function freeSpot(x, z, r = 1.6) {
  for (let d = 0; d < 120; d += 2)
    for (let a = 0; a < 6.283; a += 0.5) {
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (!blocked(px, pz, r)) return [px, pz];
    }
  return [x, z];
}

// ---------------------------------------------------------------- character
const box = (w, h, d, color, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
};
// The student avatar has no animations of its own, so the Soldier's Idle / Walk / Run
// clips are retargeted onto its skeleton (both use Mixamo-style bone names).
const person = new THREE.Group();
const body = charGltf.scene;
body.rotation.y = CHAR_YAW;
let skin = null;
body.traverse((o) => {
  if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; }
  if (o.isSkinnedMesh && !skin) skin = o;
});
// make him read as a student: no hat, and a backpack riding on the upper spine bone
for (const n of HIDE_PARTS) { const o = body.getObjectByName(n); if (o) o.visible = false; }
for (const n in RECOLOR) {
  const o = body.getObjectByName(n);
  if (o) { o.material = new THREE.MeshStandardMaterial({ color: RECOLOR[n], roughness: 0.9, normalMap: o.material.normalMap }); }
}
{
  const spine = body.getObjectByName('Spine2') || body.getObjectByName('Spine1');
  const pack = new THREE.Group();
  pack.add(box(0.31, 0.42, 0.16, 0x1f4e8c, 0, 0, 0));            // main bag
  pack.add(box(0.33, 0.06, 0.17, 0x163a69, 0, 0.19, 0));         // top flap
  pack.add(box(0.23, 0.17, 0.05, 0x163a69, 0, -0.09, -0.1));     // front pocket
  pack.add(box(0.05, 0.05, 0.03, 0xd9a520, 0, 0.02, -0.13));     // zip pull
  for (const sx of [-0.105, 0.105]) {
    pack.add(box(0.05, 0.03, 0.27, 0x101827, sx, 0.2, 0.17));     // strap over the shoulder
    pack.add(box(0.05, 0.36, 0.025, 0x101827, sx, 0.03, 0.295)); // strap down the chest
  }
  pack.position.set(0, 0.0, -0.165);
  spine.add(pack);
  // the avatar's hair was part of the hat, so give him a simple short haircut
  const headBone = body.getObjectByName('Head');
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.103, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
    new THREE.MeshStandardMaterial({ color: 0x15100c, roughness: 1 }));
  hair.position.set(0, 0.098, 0.012);
  hair.scale.set(1.0, 1.0, 1.1);
  hair.rotation.x = -0.3;
  hair.castShadow = true;
  headBone.add(hair);
}
person.add(body);
scene.add(person);
if (POST) body.traverse((o) => { if (o.isMesh) patchMaterial(o.material, CATEGORY.actor, { constantId: 1 }); });
softenNormals(body, 0.7);
const srcSkeleton = new THREE.Skeleton(new THREE.SkeletonHelper(animGltf.scene).bones);
const mixer = new THREE.AnimationMixer(skin);
const anim = {};
for (const name of ['Idle', 'Walk', 'Run']) {
  const src = THREE.AnimationClip.findByName(animGltf.animations, name);
  const clip = SkeletonUtils.retargetClip(skin, srcSkeleton, src, {
    hip: 'mixamorigHips',
    scale: 1,
    hipInfluence: new THREE.Vector3(0, 1, 0),   // keep the walk in place; the game moves the player
    getBoneName: (bone) => 'mixamorig' + bone.name,
  });
  clip.name = name;
  anim[name] = mixer.clipAction(clip);
  anim[name].play();
  anim[name].setEffectiveWeight(name === 'Idle' ? 1 : 0);
}
const WALK_SPEED = 2.0, RUN_SPEED = 6.5;
function animate(speed, dt) {
  const k = Math.min(1, dt * 8);
  const run = Math.max(0, Math.min(1, (speed - WALK_SPEED) / (RUN_SPEED - WALK_SPEED - 1)));
  const walk = Math.min(1, speed / 0.8) * (1 - run);
  const want = { Idle: Math.max(0, 1 - walk - run), Walk: walk, Run: run };
  for (const n in want) anim[n].setEffectiveWeight(anim[n].getEffectiveWeight() + (want[n] - anim[n].getEffectiveWeight()) * k);
  anim.Walk.timeScale = Math.max(0.6, speed / 1.7);
  anim.Run.timeScale = Math.max(0.7, speed / 5.2);
  mixer.update(dt);
}

// ---------------------------------------------------------------- auto-rickshaw
const headlights = [];   // auto headlight materials, brightened at dusk
function makeAuto() {
  const g = new THREE.Group();
  const shell = box(1.3, 0.55, 2.3, 0x1f8a3b, 0, 0.62, 0);     // green body (painted metal)
  shell.material.name = 'auto_body'; shell.material.metalness = 0.25; shell.material.roughness = 0.45;
  g.add(shell);
  g.add(box(1.25, 0.08, 2.2, 0x111111, 0, 0.92, 0));
  g.add(box(1.3, 0.1, 2.1, 0xf2c21a, 0, 1.78, -0.1));          // yellow roof
  g.add(box(1.25, 0.8, 0.08, 0xf2c21a, 0, 1.36, -1.1));        // back panel
  for (const sx of [-0.6, 0.6]) g.add(box(0.06, 0.8, 0.06, 0x222222, sx, 1.34, 0.75));
  g.add(box(0.7, 0.5, 0.5, 0x1f8a3b, 0, 0.7, 1.3));            // nose
  const lamp = box(0.5, 0.25, 0.05, 0xfff3b0, 0, 0.9, 1.56);   // headlight: glows (and blooms) at dusk
  lamp.material.name = 'auto_headlight'; lamp.material.emissive.set(0xfff3b0);
  headlights.push(lamp.material);
  g.add(lamp);
  g.add(box(1.0, 0.3, 0.5, 0x3a3a3a, 0, 1.0, -0.6));           // seat
  const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.16, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wm = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
  const wheels = [[0, 0.28, 1.35], [-0.62, 0.28, -0.8], [0.62, 0.28, -0.8]].map((p) => {
    const w = new THREE.Mesh(wheelGeo, wm); w.position.set(...p); w.castShadow = true; g.add(w); return w;
  });
  g.userData.wheels = wheels;
  return g;
}

// ---------------------------------------------------------------- places + labels
const MAJOR_KINDS = new Set(['building', 'college', 'park', 'university', 'pitch', 'school', 'hospital', 'place_of_worship']);
const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'ice_cream', 'bar', 'pub']);
const SKIP = new Set(['gate', 'bench', 'waste_basket', 'street_lamp', 'traffic_signals']);
const labels = [];
function makeLabel(text, major, food) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const fs = major ? 44 : 34;
  g.font = `600 ${fs}px "Segoe UI", sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + 36;
  c.width = w; c.height = fs + 26;
  g.font = `600 ${fs}px "Segoe UI", sans-serif`;
  g.fillStyle = major ? 'rgba(150,35,25,.9)' : food ? 'rgba(190,105,10,.88)' : 'rgba(20,26,38,.82)';
  g.beginPath(); g.roundRect(0, 0, c.width, c.height, 14); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 18, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthWrite: false, transparent: true }));
  const k = 0.00052;
  sp.scale.set(c.width * k, c.height * k, 1);
  sp.renderOrder = 5;
  if (POST) patchMaterial(sp.material, CATEGORY.ui);
  return sp;
}
performance.mark('tour:collision');
const places = [];
for (const p of S.pois) {
  if (SKIP.has(p.kind) || !p.name || p.name.length > 46) continue;
  const major = MAJOR_KINDS.has(p.kind);
  const sp = makeLabel(p.name, major, FOOD.has(p.kind));
  sp.position.set(p.x, (p.h || (major ? 9 : 4.5)) + (major ? 5 : 1.5), -p.y);
  sp.userData.range = major ? 520 : 110;
  scene.add(sp);
  labels.push(sp);
  if (major) places.push({ name: p.name, x: p.x, z: -p.y });
}
const namedRoads = S.roads.filter((r) => r.name).map((r) => ({ name: r.name, pts: r.pts.map((p) => [p[0], -p[1]]) }));

// ---------------------------------------------------------------- minimap (pre-rendered, 1px = 1m)
performance.mark('tour:labels');
const mapCv = document.createElement('canvas');
mapCv.width = Math.ceil(BX1 - BX0); mapCv.height = Math.ceil(BY1 - BY0);
{
  const g = mapCv.getContext('2d');
  const X = (x) => x - BX0, Y = (y) => BY1 - y;
  const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); if (close) g.closePath(); };
  g.fillStyle = '#d9d2bd'; g.fillRect(0, 0, mapCv.width, mapCv.height);
  const AC = { college: '#cfd6ae', park: '#8fbf7a', grass: '#a9cf8c', pitch: '#9fd08a', playground: '#dcc79a', parking: '#bdbdbd', plaza: '#d8d0c0', water: '#6fa8c9' };
  for (const k of ['college', 'park', 'grass', 'playground', 'parking', 'plaza', 'pitch', 'water'])
    for (const a of S.areas) if (a.kind === k) { path(a.pts, true); g.fillStyle = AC[k]; g.fill(); }
  g.lineCap = g.lineJoin = 'round';
  for (const r of S.roads) { path(r.pts); g.lineWidth = Math.max(2.5, r.w); g.strokeStyle = r.w >= 9 ? '#fdfdfd' : r.w < 3 ? '#efe6d2' : '#f4f1ea'; g.stroke(); }
  for (const b of S.buildings) { path(b.pts, true); g.fillStyle = b.style === 'brick' ? '#b5523f' : '#9a968c'; g.fill(); }
  path(S.campus, true); g.setLineDash([10, 8]); g.lineWidth = 4; g.strokeStyle = '#d0271d'; g.stroke(); g.setLineDash([]);
}
const mini = $('mini'), mg = mini.getContext('2d');
performance.mark('tour:minimap');
function drawMini(x, z, heading) {
  const R = 95, span = 320;                      // metres shown across
  mg.save();
  mg.clearRect(0, 0, 190, 190);
  mg.beginPath(); mg.arc(R, R, R, 0, 6.3); mg.clip();
  mg.fillStyle = '#d9d2bd'; mg.fillRect(0, 0, 190, 190);
  const sx = x - BX0 - span / 2, sy = BY1 + z - span / 2;
  mg.drawImage(mapCv, sx, sy, span, span, 0, 0, 190, 190);
  mg.translate(R, R); mg.rotate(Math.PI - heading);
  mg.beginPath(); mg.moveTo(0, -10); mg.lineTo(7, 8); mg.lineTo(0, 4); mg.lineTo(-7, 8); mg.closePath();
  mg.fillStyle = '#1565c0'; mg.fill(); mg.lineWidth = 2; mg.strokeStyle = '#fff'; mg.stroke();
  mg.restore();
}

// ---------------------------------------------------------------- state
const keys = new Set();
const player = { x: 0, z: 0, y: 0, vy: 0, heading: 0, speed: 0, phase: 0 };
const cam = { yaw: Math.PI, pitch: 0.32, dist: 7, lastMouse: -10 };
let mode = 'foot', riding = null, started = false, clock = 0;

// spawn on the campus internal road if we can find it
{
  const r = S.roads.find((r) => /South Campus/i.test(r.name)) || S.roads.find((r) => r.kind === 'service');
  const p = r ? r.pts[Math.floor(r.pts.length / 2)] : [0, 0];
  [player.x, player.z] = freeSpot(p[0], -p[1], 1.2);
}

const autos = [];
function spawnAuto(x, z, heading) {
  const [fx, fz] = freeSpot(x, z, 1.9);
  const a = { mesh: makeAuto(), x: fx, z: fz, heading, speed: 0 };
  const autoId = 2 + autos.length;
  if (POST) a.mesh.traverse((o) => { if (o.isMesh) patchMaterial(o.material, CATEGORY.actor, { constantId: autoId }); });
  a.mesh.position.set(fx, GROUND, fz); a.mesh.rotation.y = heading;
  scene.add(a.mesh); autos.push(a);
}
spawnAuto(player.x + 5, player.z + 3, 0.6);
{
  const r2 = rng(5);
  const drivable = S.roads.filter((r) => ['residential', 'tertiary', 'secondary', 'service'].includes(r.kind) && r.pts.length > 2);
  for (let i = 0; i < 14 && drivable.length; i++) {
    const r = drivable[Math.floor(r2() * drivable.length)];
    const k = Math.floor(r2() * (r.pts.length - 1));
    const a = r.pts[k], b = r.pts[k + 1];
    spawnAuto(a[0], -a[1], Math.atan2(b[0] - a[0], -(b[1] - a[1])));
  }
}

function teleport(x, z) {
  if (mode === 'drive') exitAuto();
  [player.x, player.z] = freeSpot(x, z, 1.2);
  player.y = 0; player.vy = 0;
}
function nearestAuto() {
  let best = null, bd = 4.2;
  for (const a of autos) { const d = Math.hypot(a.x - player.x, a.z - player.z); if (d < bd) { bd = d; best = a; } }
  return best;
}
function enterAuto(a) { mode = 'drive'; riding = a; person.visible = false; $('speed').style.display = 'block'; audio.enterAuto(a.mesh); }
function exitAuto() {
  const a = riding;
  const side = [Math.cos(a.heading), -Math.sin(a.heading)];
  let spot = null;
  for (const s of [1.7, -1.7]) { const x = a.x + side[0] * s, z = a.z + side[1] * s; if (!blocked(x, z, 0.45)) { spot = [x, z]; break; } }
  [player.x, player.z] = spot || freeSpot(a.x, a.z, 0.6);
  player.heading = a.heading; a.speed = 0;
  mode = 'foot'; riding = null; person.visible = true; $('speed').style.display = 'none';
  audio.exitAuto();
}

// ---------------------------------------------------------------- input
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (placesEl.style.display === 'flex') {
    // the places panel owns the keyboard while open: typing filters, arrows move, Esc closes
    if (e.code === 'Escape') togglePlaces(false);
    else if (e.code === 'ArrowDown' || e.code === 'ArrowUp') { movePlaceFocus(e.code === 'ArrowDown' ? 1 : -1); e.preventDefault(); }
    return;
  }
  keys.add(e.code);
  if (!started) return;
  if (e.code === 'KeyF') { if (mode === 'drive') exitAuto(); else { const a = nearestAuto(); if (a) enterAuto(a); } }
  if (e.code === 'KeyT') togglePlaces();
  if (e.code === 'KeyL') { tod.cycle(); syncTod(); audio.playUI('switch'); }
  if (e.code === 'KeyH' && mode === 'drive') audio.horn();
  if (e.code === 'KeyM') { audio.toggleMute(); syncVolume(); }
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
let dragging = false;
// pointer lock is optional: if the browser refuses it, click-and-drag still turns the camera
const lockMouse = () => { try { Promise.resolve(canvas.requestPointerLock?.()).catch(() => {}); } catch { /* ignore */ } };
canvas.addEventListener('mousedown', () => { dragging = true; if (started && !document.pointerLockElement) lockMouse(); });
addEventListener('mouseup', () => (dragging = false));
addEventListener('mousemove', (e) => {
  if (!started || !(document.pointerLockElement === canvas || dragging)) return;
  cam.yaw -= e.movementX * 0.0026;
  cam.pitch = Math.max(-0.12, Math.min(1.35, cam.pitch + e.movementY * 0.0022));
  cam.lastMouse = clock;
});
addEventListener('wheel', (e) => { cam.dist = Math.max(3, Math.min(60, cam.dist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: true });

const placesEl = $('places');
const filterEl = $('placeFilter');
function filterPlaces() {
  const q = filterEl.value.trim().toLowerCase();
  let shown = 0;
  for (const b of $('list').children) { b.hidden = !!q && !b.textContent.toLowerCase().includes(q); if (!b.hidden) shown++; }
  $('noPlaces').style.display = shown ? 'none' : 'block';
}
function movePlaceFocus(dir) {
  const items = [filterEl, ...$('list').querySelectorAll('button:not([hidden])')];
  const i = items.indexOf(document.activeElement);
  items[(i + dir + items.length) % items.length].focus();
}
function togglePlaces(force) {
  const show = force ?? placesEl.style.display !== 'flex';
  placesEl.style.display = show ? 'flex' : 'none';
  if (show) {
    document.exitPointerLock?.();
    filterEl.value = '';
    filterPlaces();
    filterEl.focus();
  }
  audio.playUI(show ? 'open' : 'close');
}
{
  const list = $('list');
  const sorted = [...places].sort((a, b) => a.name.localeCompare(b.name));
  for (const p of sorted) {
    const b = document.createElement('button');
    b.textContent = p.name;
    b.setAttribute('role', 'listitem');
    b.onclick = () => { teleport(p.x, p.z); togglePlaces(false); audio.playUI('teleport'); };
    b.onmouseenter = () => audio.playUI('hover', 0.4);
    list.appendChild(b);
  }
  $('closePlaces').onclick = () => togglePlaces(false);
  filterEl.addEventListener('input', filterPlaces);
  // Enter in the filter jumps to the first match
  filterEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') list.querySelector('button:not([hidden])')?.click(); });
}

// ---------------------------------------------------------------- update
const ray = new THREE.Raycaster();
const tmp = new THREE.Vector3(), head = new THREE.Vector3();
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

function updateFoot(dt) {
  const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const s = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  let vx = 0, vz = 0;
  if (f || s) {
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
    const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
    vx = fx * f + rx * s; vz = fz * f + rz * s;
    const l = Math.hypot(vx, vz); vx /= l; vz /= l;
    player.heading = lerpAngle(player.heading, Math.atan2(vx, vz), Math.min(1, dt * 12));
  }
  const target = (f || s) ? (run ? RUN_SPEED : WALK_SPEED) : 0;
  player.speed += (target - player.speed) * Math.min(1, dt * 10);
  const step = player.speed * dt;
  const nx = player.x + vx * step, nz = player.z + vz * step;
  const R = 0.42;
  if (!blocked(nx, nz, R)) { player.x = nx; player.z = nz; }
  else if (!blocked(nx, player.z, R)) player.x = nx;
  else if (!blocked(player.x, nz, R)) player.z = nz;
  else player.speed = 0;
  if (keys.has('Space') && player.y === 0) player.vy = 6.2;
  const wasAirborne = player.y > 0;
  player.vy -= 18 * dt;
  player.y = Math.max(0, player.y + player.vy * dt);
  if (player.y === 0) player.vy = 0;
  if (wasAirborne && player.y === 0) audio.land();

  person.position.set(player.x, GROUND + player.y, player.z);
  person.rotation.y = player.heading;
}

function updateDrive(dt) {
  const a = riding;
  const acc = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const st = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
  if (acc) a.speed += acc * (acc * a.speed < 0 ? 16 : 7) * dt;
  else a.speed -= Math.sign(a.speed) * Math.min(Math.abs(a.speed), 3.5 * dt);
  if (keys.has('Space')) a.speed -= Math.sign(a.speed) * Math.min(Math.abs(a.speed), 22 * dt);
  a.speed = Math.max(-5, Math.min(15, a.speed));
  a.heading += st * 1.7 * dt * Math.max(-1, Math.min(1, a.speed / 4));
  const nx = a.x + Math.sin(a.heading) * a.speed * dt, nz = a.z + Math.cos(a.heading) * a.speed * dt;
  const fx = nx + Math.sin(a.heading) * 0.9 * Math.sign(a.speed || 1), fz = nz + Math.cos(a.heading) * 0.9 * Math.sign(a.speed || 1);
  if (blocked(fx, fz, 0.8) || blocked(nx, nz, 0.8)) a.speed *= -0.25;
  else { a.x = nx; a.z = nz; }
  a.mesh.position.set(a.x, GROUND, a.z);
  a.mesh.rotation.y = a.heading;
  for (const w of a.mesh.userData.wheels) w.rotation.x += a.speed * dt / 0.28;
  player.x = a.x; player.z = a.z; player.heading = a.heading;
  if (clock - cam.lastMouse > 1.5 && Math.abs(a.speed) > 0.5) cam.yaw = lerpAngle(cam.yaw, a.heading + Math.PI, Math.min(1, dt * 2.5));
  $('kmh').textContent = Math.round(Math.abs(a.speed) * 3.6);
}

function updateCamera() {
  const h = mode === 'drive' ? 1.9 : 1.55 + player.y;
  const dist = mode === 'drive' ? Math.max(cam.dist, 8) : cam.dist;
  head.set(player.x, GROUND + h, player.z);
  tmp.set(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
  let d = dist;
  ray.set(head, tmp); ray.far = dist + 0.6;
  const hit = ray.intersectObjects(wallMeshes, false)[0];
  if (hit) d = Math.max(0.9, hit.distance - 0.5);
  camera.position.copy(head).addScaledVector(tmp, d);
  if (camera.position.y < GROUND + 0.4) camera.position.y = GROUND + 0.4;
  camera.lookAt(head);
  sun.target.position.set(Math.round(player.x / 4) * 4, 0, Math.round(player.z / 4) * 4);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
}

let hudT = 0;
function updateHud(dt) {
  drawMini(player.x, player.z, player.heading);
  for (const l of labels) l.visible = Math.hypot(l.position.x - player.x, l.position.z - player.z) < l.userData.range;
  const a = mode === 'foot' ? nearestAuto() : null;
  const pr = $('prompt');
  if (mode === 'drive') { pr.style.display = 'block'; pr.textContent = 'F — auto se utro    Space — brake'; }
  else if (a) { pr.style.display = 'block'; pr.textContent = 'F — auto-rickshaw mein baitho'; }
  else pr.style.display = 'none';
  if ((hudT -= dt) > 0) return;
  hudT = 0.4;
  let best = null, bd = 95;
  for (const p of places) { const d = Math.hypot(p.x - player.x, p.z - player.z); if (d < bd) { bd = d; best = p.name; } }
  let road = null, rd = 22;
  for (const r of namedRoads) for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((player.x - ax) * dx + (player.z - az) * dz) / l2));
    const d = Math.hypot(player.x - ax - t * dx, player.z - az - t * dz);
    if (d < rd) { rd = d; road = r.name; }
  }
  $('placeBig').textContent = best || road || 'South Campus';
  $('placeSmall').textContent = best && road ? road : 'University of Delhi';
  // time can also change from code (window.__tour.tod.set); keep the slider honest
  if (document.activeElement !== todRange && Math.abs(+todRange.value - tod.t) > 1e-3) syncTod();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now; clock += dt;
  if (started && placesEl.style.display !== 'flex') (mode === 'foot' ? updateFoot : updateDrive)(dt);
  else if (!started) { if (!REDUCED_MOTION) cam.yaw += dt * 0.12; person.position.set(player.x, GROUND, player.z); }
  if (person.visible) animate(started && mode === 'foot' ? player.speed : 0, dt);
  updateCamera();
  veg.update(dt, camera.position, sun, hemi);
  updateHud(dt);
  if (started) audio.update(dt, {
    x: player.x, z: player.z, mode, speed: player.speed, grounded: player.y === 0,
    phase: stepPhase(), autoSpeed: riding ? riding.speed : 0,
  });
  if (post) post.render(dt);
  else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- post-processing + time of day
performance.mark('tour:post-start');
if (POST) {
  post = await createPost({
    renderer, scene, camera, sunDir, tier: TIER,
    lutUrls: {
      morning: new URL('./assets/lut/lut-morning.png', import.meta.url).href,
      noon: new URL('./assets/lut/lut-noon.png', import.meta.url).href,
      evening: new URL('./assets/lut/lut-evening.png', import.meta.url).href,
    },
  });
  resize();
}
let skyEnv = null;   // created after the first tod.set(), which already calls onSkyChange
const tod = createTimeOfDay({
  scene, sky, sun, hemi, renderer, sunDir, shared: gbShared,
  setLutWeights: post ? post.setLutWeights : () => {},
  setBloomThreshold: post?.setBloomThreshold,
  onChange: () => onSkyChange(),
});
const todRange = $('todRange');
function syncTod() { todRange.value = tod.t; $('todLabel').textContent = tod.label; }
todRange.addEventListener('input', () => { tod.set(+todRange.value); $('todLabel').textContent = tod.label; });
// give keyboard focus back to the game after using the slider
todRange.addEventListener('change', () => todRange.blur());
tod.set(0.5);
syncTod();
// soft sky lighting for the PBR materials, rebuilt when the time of day changes
function onSkyChange() {
  skyEnv?.invalidate();
  for (const m of headlights) m.emissiveIntensity = 0.2 + 5 * gbShared.uNight.value;
  // the UI palette follows the time of day (see :root[data-tod] in index.html)
  document.documentElement.dataset.tod = tod ? tod.label.toLowerCase() : 'dopahar';
}
skyEnv = createSkyEnvironment(renderer, scene, sky);
onSkyChange();

// ---------------------------------------------------------------- audio
// created now, but the AudioContext only exists after the first click (autoplay policy)
const audio = createAudio({ camera, scene: S, baseUrl: new URL('audio/', document.baseURI).href, tier: TIER });
/** 0..1 position in the dominant walk/run cycle, for footsteps (two steps per cycle). */
function stepPhase() {
  const a = anim.Run.getEffectiveWeight() > anim.Walk.getEffectiveWeight() ? anim.Run : anim.Walk;
  const d = a.getClip().duration;
  return d ? (a.time % d) / d : 0;
}
const volRange = $('volRange'), muteBtn = $('muteBtn');
function syncVolume() {
  volRange.value = audio.muted ? 0 : audio.volume;
  muteBtn.textContent = audio.muted ? 'Band' : 'Chalu';
  muteBtn.setAttribute('aria-pressed', String(audio.muted));
}
volRange.addEventListener('input', () => { audio.setVolume(+volRange.value); syncVolume(); });
volRange.addEventListener('change', () => volRange.blur());
muteBtn.addEventListener('click', () => { audio.toggleMute(); syncVolume(); muteBtn.blur(); });
syncVolume();
for (const b of [$('go'), $('closePlaces')]) b.addEventListener('mouseenter', () => audio.playUI('hover', 0.4));

bar.style.width = '100%';
const go = $('go');
go.disabled = false;
performance.mark('tour:ready');
// startup stages in ms, for profiling: window.__tour.startup()
const startupTimes = () => {
  const m = Object.fromEntries(performance.getEntriesByType('mark').filter((e) => e.name.startsWith('tour:')).map((e) => [e.name.slice(5), Math.round(e.startTime)]));
  return m;
};
go.textContent = 'Tour shuru karo';
go.onclick = () => {
  started = true;
  $('start').style.display = 'none';
  cam.yaw = player.heading + Math.PI;
  lockMouse();
  audio.start().then(() => audio.playUI('confirm')).catch((err) => console.warn('audio unavailable', err));
};
// Debug: render one frame from a fixed camera and return it as a PNG data URL.
// Used for before/after comparisons; the game camera is restored on the next frame.
function capture(view) {
  const [px, py, pz, tx, ty, tz] = view;
  person.visible = false;
  camera.position.set(px, py, pz);
  camera.lookAt(tx, ty, tz);
  sun.target.position.set(Math.round(tx / 4) * 4, 0, Math.round(tz / 4) * 4);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
  for (const l of labels) l.visible = false;
  if (post) post.render(0);
  else renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  person.visible = mode === 'foot';
  return url;
}
window.__tour = { startup: startupTimes, audio, veg, body, player, cam, autos, places, teleport, blocked, keys, renderer, scene, camera, capture, post, tod, shared: gbShared, tier: POST ? TIER : 'off', get mode() { return mode; } };
requestAnimationFrame(frame);
