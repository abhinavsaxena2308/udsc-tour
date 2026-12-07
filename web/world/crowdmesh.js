// Batched skinned crowd: every character drawn by two InstancedMeshes (near: full detail,
// mid: the same vertices with a meshoptimizer-simplified index), with skinning done in the
// vertex shader from a baked bone texture (one row per animation frame).
// Callers queue people each frame with begin(camera) / push(...) / end().
//
// Built at startup from the student avatar that is already loaded for the player, so the
// crowd matches the player and adds no download:
//   - parts kept: head, body, top, bottom, shoes, eyes (hat, beard, teeth dropped)
//   - their textures are drawn into one atlas render target, so one material serves all
//   - hair (short / long), a backpack, a sling bag, a knee-length kurta and a dupatta are
//     generated and skinned to bones; each instance switches them on or off with flags
//   - per instance also a body build (lateral scale) and the dupatta colour
//   - Idle / Walk / Run are retargeted (same as the player) and baked: per frame, per bone,
//     the 3x4 matrix bone.matrixWorld * boneInverse goes into a float texture
//   - per instance: two frame rows + blend weight, part flags, clothes / skin / hair colour
//
// Instance ids start at 100 in the G-buffer, so outlines separate people from the player.

import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

export const PART = { SKIN: 0, BODY: 1, TOP: 2, BOTTOM: 3, SHOES: 4, EYES: 5, HAIR: 6, HAIR_LONG: 7, BACKPACK: 8, SLING: 9, KURTA: 10, DUPATTA: 11 };
export const FLAG = { BACKPACK: 1, SLING: 2, LONG_HAIR: 4, KURTA: 8, DUPATTA: 16 };

const KEEP = {
  Wolf3D_Head: PART.SKIN, Wolf3D_Body: PART.BODY, Wolf3D_Outfit_Top: PART.TOP,
  Wolf3D_Outfit_Bottom: PART.BOTTOM, Wolf3D_Outfit_Footwear: PART.SHOES, EyeLeft: PART.EYES, EyeRight: PART.EYES,
};
// atlas 2048 x 1024, cells of 512: [cx, cy]
const CELL = { head: [0, 0], top: [1, 0], bottom: [2, 0], shoes: [3, 0], eyes: [0, 1], body: [1, 1], white: [2, 1] };
const CELL_OF_PART = { [PART.SKIN]: 'head', [PART.BODY]: 'body', [PART.TOP]: 'top', [PART.BOTTOM]: 'bottom', [PART.SHOES]: 'shoes', [PART.EYES]: 'eyes' };
const FPS = { Idle: 15, Walk: 30, Run: 30 };
const NEAR_LOD = 35;      // full detail closer than this (metres from the camera)
const DRAW_RADIUS = 120;  // beyond this a person is a few pixels tall: not drawn

/** rows into the bone texture for each clip: { start, frames, duration } */
export function frameRow(clip, t) {
  const f = Math.floor((((t / clip.duration) % 1) + 1) % 1 * clip.frames);
  return clip.start + Math.min(clip.frames - 1, f);
}

/**
 * @param {object} o
 * @param {THREE.Object3D} o.source  the loaded student scene (not modified)
 * @param {object} o.animGltf        anims.glb (Idle / Walk / Run on the Soldier skeleton)
 * @param {THREE.WebGLRenderer} o.renderer
 * @param {number} o.max             instance capacity (mid layer)
 * @param {number} [o.maxNear]      instance capacity of the full-detail layer
 * @param {number} o.yaw             model yaw so that +z is forward (applied per instance; the
 *                                   retargeted clips set world-space bone rotations, so turning
 *                                   the clone before baking would have no effect)
 * @param {(mat: THREE.Material) => void} [o.patch]  G-buffer patch for the main material
 */
export async function createCrowdMesh({ source, animGltf, renderer, max, maxNear = 40, yaw, patch }) {
  const root = SkeletonUtils.clone(source);
  root.updateMatrixWorld(true);
  const skins = [];
  root.traverse((o) => { if (o.isSkinnedMesh && o.name in KEEP) skins.push(o); });
  const skel = skins[0].skeleton;
  const boneIndex = (name) => skel.bones.findIndex((b) => b.name === name);

  // ---------------------------------------------------------------- texture atlas
  const skinFix = new THREE.Vector3(1, 1, 1);
  const atlas = new THREE.WebGLRenderTarget(2048, 1024, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace, anisotropy: 4,
  });
  {
    const sc = new THREE.Scene();
    const cam = new THREE.OrthographicCamera();
    const quad = (cell, map, color) => {
      const [cx, cy] = CELL[cell];
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: { map: { value: map }, color: { value: color }, rect: { value: new THREE.Vector4(cx * 0.25, cy * 0.5, 0.25, 0.5) } },
        vertexShader: 'uniform vec4 rect; varying vec2 vUv; void main(){ vUv = uv; vec2 p = rect.xy + uv * rect.zw; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }',
        fragmentShader: map
          ? 'uniform sampler2D map; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(map, vUv).rgb, 1.0); }'
          : 'uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.0); }',
        depthTest: false, depthWrite: false,
      }));
      m.frustumCulled = false;
      sc.add(m);
    };
    const mat = (name) => skins.find((s) => s.name === name)?.material;
    quad('head', mat('Wolf3D_Head').map);
    quad('top', mat('Wolf3D_Outfit_Top').map);
    quad('bottom', mat('Wolf3D_Outfit_Bottom').map);
    quad('shoes', mat('Wolf3D_Outfit_Footwear').map);
    quad('eyes', mat('EyeLeft').map);
    quad('body', null, mat('Wolf3D_Body').color.clone());
    quad('white', null, new THREE.Color(1, 1, 1));
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(atlas);
    renderer.render(sc, cam);
    renderer.setRenderTarget(prev);
    // the face texture is paler than the body's flat skin colour; measure the face's skin
    // pixels once so the shader can bring it to the body tone (hands and face then match)
    const px = new Uint8Array(512 * 512 * 4);
    renderer.readRenderTargetPixels(atlas, 0, 0, 512, 512, px);
    const acc = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (r > 70 && r > g && g > b && r - b > 25) { acc[0] += r; acc[1] += g; acc[2] += b; n++; }
    }
    if (n > 1000) {
      const face = new THREE.Color().setRGB(acc[0] / n / 255, acc[1] / n / 255, acc[2] / n / 255, THREE.SRGBColorSpace);
      const body = mat('Wolf3D_Body').color;
      skinFix.set(...[body.r / face.r, body.g / face.g, body.b / face.b].map((v) => Math.min(1.3, Math.max(0.3, v))));
    }
    sc.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }
  const cellUv = (cell, u, v) => {
    const [cx, cy] = CELL[cell];
    const k = (t) => 0.004 + Math.min(1, Math.max(0, t)) * 0.992;   // keep mips inside the cell
    return [(cx + k(u)) * 0.25, (cy + k(v)) * 0.5];
  };

  // ---------------------------------------------------------------- merged geometry
  const P = [], N = [], UV = [], SI = [], SW = [], PT = [], SH = [], IDX = [];
  let base = 0;
  const v3 = new THREE.Vector3(), n3 = new THREE.Vector3();
  for (const s of skins) {
    const g = s.geometry, part = KEEP[s.name], cell = CELL_OF_PART[part];
    const pos = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const bm = s.bindMatrix, nm = new THREE.Matrix3().getNormalMatrix(bm);
    for (let i = 0; i < pos.count; i++) {
      v3.fromBufferAttribute(pos, i).applyMatrix4(bm);
      n3.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      P.push(v3.x, v3.y, v3.z); N.push(n3.x, n3.y, n3.z);
      UV.push(...cellUv(cell, uv.getX(i), uv.getY(i)));
      SI.push(si.getX(i), si.getY(i), si.getZ(i), si.getW(i));
      SW.push(sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i));
      PT.push(part); SH.push(1);
    }
    const index = g.index;
    for (let i = 0; i < index.count; i++) IDX.push(base + index.getX(i));
    base += pos.count;
  }
  // rigid pieces fixed to one bone: geometry in bone space -> bind space via inverse(boneInverse)
  const rigid = (geo, boneName, local, part, shade = 1) => {
    const bi = boneIndex(boneName);
    const bind = skel.boneInverses[bi].clone().invert().multiply(local);
    const nm = new THREE.Matrix3().getNormalMatrix(bind);
    const g = geo.index ? geo : geo;
    const pos = g.attributes.position, nrm = g.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      v3.fromBufferAttribute(pos, i).applyMatrix4(bind);
      n3.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      P.push(v3.x, v3.y, v3.z); N.push(n3.x, n3.y, n3.z);
      UV.push(...cellUv('white', 0.5, 0.5));
      SI.push(bi, 0, 0, 0); SW.push(1, 0, 0, 0);
      PT.push(part); SH.push(shade);
    }
    for (let i = 0; i < g.index.count; i++) IDX.push(base + g.index.getX(i));
    base += pos.count;
    geo.dispose();
  };
  const M = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  // hair: the same short cut as the player, and a long variant that adds a fall down the back
  rigid(new THREE.SphereGeometry(0.103, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), 'Head', M(0, 0.098, 0.012, -0.3, 0, 0, 1, 1, 1.1), PART.HAIR);
  // long: a slightly larger shell open over the face (bone +z is the face), its lower half
  // stretched down to the shoulders so it frames the face from the front
  {
    const g = new THREE.SphereGeometry(0.109, 18, 12, 0.72 * Math.PI, 1.56 * Math.PI, 0, 0.86 * Math.PI);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setY(i, p.getY(i) * 2.3);
    g.computeVertexNormals();
    rigid(g, 'Head', M(0, 0.098, 0.004, -0.3, 0, 0, 1.0, 1.0, 1.1), PART.HAIR_LONG);
  }
  // backpack on Spine2, same proportions as the player's
  const bp = [
    [box(0.31, 0.42, 0.16), M(0, 0, -0.165), 1],
    [box(0.33, 0.06, 0.17), M(0, 0.19, -0.165), 0.8],
    [box(0.23, 0.17, 0.05), M(0, -0.09, -0.265), 0.8],
    [box(0.05, 0.03, 0.27), M(-0.105, 0.2, 0.005), 0.18],
    [box(0.05, 0.03, 0.27), M(0.105, 0.2, 0.005), 0.18],
    [box(0.05, 0.36, 0.025), M(-0.105, 0.03, 0.13), 0.18],
    [box(0.05, 0.36, 0.025), M(0.105, 0.03, 0.13), 0.18],
  ];
  for (const [g, m, sh] of bp) rigid(g, 'Spine2', m, PART.BACKPACK, sh);
  // sling bag at the left hip, strap across the chest
  rigid(box(0.07, 0.26, 0.3), 'Hips', M(0.2, -0.08, 0.0), PART.SLING);
  rigid(box(0.03, 0.62, 0.015), 'Spine2', M(0.0, -0.02, 0.13, 0, 0, -0.85), PART.SLING, 0.3);
  rigid(box(0.03, 0.62, 0.015), 'Spine2', M(0.0, -0.02, -0.15, 0, 0, 0.85), PART.SLING, 0.3);
  // kurta: the tunic below the waist, a flared open cone on the hips down to the knees, wide
  // enough that the thighs swing inside it; the shirt above takes the same colour
  {
    const g = new THREE.CylinderGeometry(0.17, 0.235, 0.58, 18, 1, true);
    rigid(g, 'Hips', M(0, -0.19, 0.0, 0, 0, 0, 1.0, 1.0, 0.84), PART.KURTA, 0.92);
  }
  // dupatta worn as a stole: over both shoulders, the ends falling straight down the front and a
  // wide fall down the back
  rigid(box(0.34, 0.5, 0.01), 'Spine2', M(0.0, -0.13, -0.128, 0.08), PART.DUPATTA, 0.85);
  for (const s of [-1, 1]) {
    rigid(box(0.1, 0.5, 0.01), 'Spine2', M(s * 0.115, -0.13, 0.118, -0.06), PART.DUPATTA, 1.0);
    rigid(box(0.1, 0.012, 0.25), 'Spine2', M(s * 0.115, 0.125, -0.005), PART.DUPATTA, 0.95);   // over the shoulder
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  geo.setAttribute('aSkinIdx', new THREE.Float32BufferAttribute(SI, 4));
  geo.setAttribute('aSkinW', new THREE.Float32BufferAttribute(SW, 4));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(PT, 1));
  geo.setAttribute('aShade', new THREE.Float32BufferAttribute(SH, 1));
  geo.setIndex(IDX);
  // mid LOD: same vertices, a simplified index (meshoptimizer, ~27 % of the triangles)
  await MeshoptSimplifier.ready;
  const [midIdx] = MeshoptSimplifier.simplify(new Uint32Array(IDX), new Float32Array(P), 3, Math.floor(IDX.length * 0.27 / 3) * 3, 0.03, []);

  // ---------------------------------------------------------------- baked animation
  const srcSkeleton = new THREE.Skeleton(new THREE.SkeletonHelper(animGltf.scene).bones);
  const mixer = new THREE.AnimationMixer(skins[0]);
  const clips = {};
  let rows = 0;
  const baked = [];
  for (const name of ['Idle', 'Walk', 'Run']) {
    const src = THREE.AnimationClip.findByName(animGltf.animations, name);
    const clip = SkeletonUtils.retargetClip(skins[0], srcSkeleton, src, {
      hip: 'mixamorigHips', scale: 1, hipInfluence: new THREE.Vector3(0, 1, 0),
      getBoneName: (bone) => 'mixamorig' + bone.name,
    });
    const frames = Math.max(2, Math.round(clip.duration * FPS[name]));
    clips[name] = { start: rows, frames, duration: clip.duration };
    baked.push([clip, frames]);
    rows += frames;
  }
  const W = skel.bones.length * 3;
  const data = new Float32Array(W * rows * 4);
  const mtx = new THREE.Matrix4();
  let row = 0;
  for (const [clip, frames] of baked) {
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.play();
    for (let f = 0; f < frames; f++, row++) {
      mixer.setTime((f / frames) * clip.duration);
      root.updateMatrixWorld(true);
      skel.bones.forEach((b, i) => {
        mtx.multiplyMatrices(b.matrixWorld, skel.boneInverses[i]);
        const e = mtx.elements;
        for (let r = 0; r < 3; r++) {
          const o = ((row * W) + i * 3 + r) * 4;
          data[o] = e[r]; data[o + 1] = e[4 + r]; data[o + 2] = e[8 + r]; data[o + 3] = e[12 + r];
        }
      });
    }
    mixer.uncacheClip(clip);
  }
  // lowest point of the body standing in the first Idle frame: the feet. Instances are lowered
  // by this so soles touch the surface (the retargeted hips leave the feet ~0.1 m up)
  let footLift = Infinity;
  {
    const r0 = clips.Idle.start;
    for (let i = 0; i < PT.length; i += 5) {
      if (PT[i] !== PART.SHOES) continue;
      let y = 0;
      for (let k = 0; k < 4; k++) {
        const w = SW[i * 4 + k];
        if (!w) continue;
        const o = ((r0 * W) + SI[i * 4 + k] * 3 + 1) * 4;   // second matrix row -> y
        y += w * (data[o] * P[i * 3] + data[o + 1] * P[i * 3 + 1] + data[o + 2] * P[i * 3 + 2] + data[o + 3]);
      }
      footLift = Math.min(footLift, y);
    }
    if (!isFinite(footLift)) footLift = 0;
  }
  const vat = new THREE.DataTexture(data, W, rows, THREE.RGBAFormat, THREE.FloatType);
  vat.needsUpdate = true;

  // ---------------------------------------------------------------- material
  const VAT_PARS = /* glsl */`
    uniform highp sampler2D uVat;
    attribute vec4 aSkinIdx; attribute vec4 aSkinW; attribute float aPart; attribute float aShade;
    attribute vec4 iAnim;
    mat4 vatBone(int y, float b) {
      int x = int(b + 0.5) * 3;
      vec4 r0 = texelFetch(uVat, ivec2(x, y), 0), r1 = texelFetch(uVat, ivec2(x + 1, y), 0), r2 = texelFetch(uVat, ivec2(x + 2, y), 0);
      return mat4(r0.x, r1.x, r2.x, 0.0, r0.y, r1.y, r2.y, 0.0, r0.z, r1.z, r2.z, 0.0, r0.w, r1.w, r2.w, 1.0);
    }
    mat4 vatSkin(int y) {
      return vatBone(y, aSkinIdx.x) * aSkinW.x + vatBone(y, aSkinIdx.y) * aSkinW.y
           + vatBone(y, aSkinIdx.z) * aSkinW.z + vatBone(y, aSkinIdx.w) * aSkinW.w;
    }
    float vatHidden() {
      float fl = iAnim.w;
      if (aPart > 7.5 && aPart < 8.5) return 1.0 - mod(floor(fl), 2.0);
      if (aPart > 8.5 && aPart < 9.5) return 1.0 - mod(floor(fl / 2.0), 2.0);
      if (aPart > 6.5 && aPart < 7.5) return 1.0 - mod(floor(fl / 4.0), 2.0);
      if (aPart > 9.5 && aPart < 10.5) return 1.0 - mod(floor(fl / 8.0), 2.0);
      if (aPart > 10.5) return 1.0 - mod(floor(fl / 16.0), 2.0);
      return 0.0;
    }
  `;
  const VAT_BASE = /* glsl */`
    mat4 vatM = vatSkin(int(iAnim.x + 0.5));
    if (iAnim.z > 0.002) vatM = vatM * (1.0 - iAnim.z) + vatSkin(int(iAnim.y + 0.5)) * iAnim.z;
  `;
  const VAT_POS = /* glsl */`
    transformed = (vatM * vec4(transformed, 1.0)).xyz;
    if (vatHidden() > 0.5) transformed = vec3(0.0);
  `;
  const shared = { uVat: { value: vat } };
  const injectVertex = (sh) => {
    sh.uniforms.uVat = shared.uVat;
    sh.vertexShader = VAT_PARS + sh.vertexShader
      .replace('#include <skinbase_vertex>', VAT_BASE)
      .replace('#include <skinnormal_vertex>', 'objectNormal = normalize(mat3(vatM) * objectNormal);')
      .replace('#include <skinning_vertex>', VAT_POS);
  };

  const material = new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = (sh) => {
    injectVertex(sh);
    sh.uniforms.uSkinFix = { value: skinFix };
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', `attribute vec4 iC1; attribute vec4 iC2; attribute vec4 iC3; attribute vec4 iC4;
        varying float vPart; varying float vShade; varying vec4 vC1; varying vec4 vC2; varying vec4 vC3; varying vec4 vC4;
        void main() { vPart = aPart; vShade = aShade; vC1 = iC1; vC2 = iC2; vC3 = iC3; vC4 = iC4;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `uniform vec3 uSkinFix; varying float vPart; varying float vShade; varying vec4 vC1; varying vec4 vC2; varying vec4 vC3; varying vec4 vC4;
        vec3 unpackRGB(float f) { float r = floor(f / 65536.0), g = floor(mod(f, 65536.0) / 256.0), b = mod(f, 256.0); return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }
        void main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // skin parts are tinted (skin tone); clothes keep their weave as brightness detail
          // and take the instance colour; hair and bags are flat colour times a shade
          float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float detail = clamp(mix(1.0, lum * 3.0, 0.45), 0.55, 1.35);
          if (vPart < 0.5) diffuseColor.rgb *= uSkinFix * vC1.w;
          else if (vPart < 1.5) diffuseColor.rgb *= vC1.w;
          else if (vPart < 2.5) diffuseColor.rgb = vC1.rgb * detail;
          else if (vPart < 3.5) diffuseColor.rgb = vC2.rgb * detail;
          else if (vPart < 4.5) diffuseColor.rgb = vC3.rgb * detail;
          else if (vPart < 5.5) {}
          else if (vPart < 7.5) diffuseColor.rgb = vec3(0.022, 0.016, 0.012) * vC2.w;
          else if (vPart < 9.5) diffuseColor.rgb = unpackRGB(vC3.w) * vShade;
          else if (vPart < 10.5) diffuseColor.rgb = vC1.rgb * vShade;      // kurta: the top's colour
          else diffuseColor.rgb = vC4.rgb * vShade;                        // dupatta
        }`);
  };
  material.customProgramCacheKey = () => 'crowd-vat';
  patch?.(material);

  const depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = injectVertex;
  depth.customProgramCacheKey = () => 'crowd-vat-depth';

  // two layers share the vertex buffers and the material; each has its own index and
  // instance buffers. near: full detail; mid: simplified, beyond NEAR_LOD metres
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  function makeLayer(index, cap, name) {
    const g = new THREE.InstancedBufferGeometry();
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(index);
    const inst = {};
    for (const k of ['iAnim', 'iC1', 'iC2', 'iC3', 'iC4']) {
      inst[k] = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(k, inst[k]);
    }
    const mesh = new THREE.InstancedMesh(g, material, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;   // culled per instance in push()
    mesh.count = 0;
    mesh.name = name;
    return { mesh, inst, cap, n: 0, triangles: index.count / 3 };
  }
  const near = makeLayer(geo.index, maxNear, 'crowd-near');
  const mid = makeLayer(new THREE.BufferAttribute(midIdx, 1), max, 'crowd-mid');
  mid.mesh.castShadow = false;   // shadows of people 35 m+ away are a few pixels; halves the cost
  const group = new THREE.Group();
  group.name = 'crowd';
  group.add(near.mesh, mid.mesh);

  // ---------------------------------------------------------------- draw list
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
  const cam = new THREE.Vector3();
  /** start a frame: everything pushed after this is culled against `camera` */
  function begin(camera) {
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    cam.copy(camera.position);
    near.n = mid.n = 0;
  }
  /**
   * queue one person: position on the ground, heading (radians from +z toward +x), scale,
   * two frame rows + blend weight, look. Returns false if culled or the layers are full.
   */
  function push(x, y, z, heading, scale, rowA, rowB, wB, look, maxDist = DRAW_RADIUS) {
    const d = Math.hypot(x - cam.x, z - cam.z);
    if (d > maxDist) return false;
    sphere.center.set(x, y + 0.9, z);
    if (!frustum.intersectsSphere(sphere)) return false;
    let L = d < NEAR_LOD ? near : mid;
    if (L.n >= L.cap) L = L === near ? mid : null;
    if (!L || L.n >= L.cap) return false;
    const i = L.n++;
    q.setFromAxisAngle(up, heading + yaw);
    const build = look.build || 1;   // slimmer / broader, height unchanged
    m4.compose(p3.set(x, y - footLift * scale, z), q, s3.set(scale * build, scale, scale * build));
    L.mesh.setMatrixAt(i, m4);
    const { iAnim, iC1, iC2, iC3, iC4 } = L.inst;
    iAnim.setXYZW(i, rowA, rowB, wB, look.flags);
    iC1.setXYZW(i, look.top[0], look.top[1], look.top[2], look.skin);
    iC2.setXYZW(i, look.bottom[0], look.bottom[1], look.bottom[2], look.hair);
    iC3.setXYZW(i, look.shoes[0], look.shoes[1], look.shoes[2], look.bag);
    const dp = look.dupatta || look.top;
    iC4.setXYZW(i, dp[0], dp[1], dp[2], 0);
    return true;
  }
  /** upload what was pushed since begin() */
  function end() {
    for (const L of [near, mid]) {
      const n = L.n;
      L.mesh.count = n;
      L.mesh.instanceMatrix.needsUpdate = true;
      L.mesh.instanceMatrix.clearUpdateRanges(); L.mesh.instanceMatrix.addUpdateRange(0, n * 16);
      for (const k in L.inst) { const a = L.inst[k]; a.needsUpdate = true; a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); }
    }
  }

  return {
    mesh: group, clips, begin, push, end, skinFix, footLift,
    triangles: { near: near.triangles, mid: mid.triangles },
    get drawn() { return { near: near.n, mid: mid.n }; },
    dispose() { geo.dispose(); material.dispose(); depth.dispose(); atlas.dispose(); vat.dispose(); },
  };
}
