// Far-tree billboards.
//
// At startup every tree model is rendered from 8 directions into one atlas (no download).
// Each cell stores: R = baked shading, G = foliage mask (1 leaves / 0 bark), A = coverage.
// Beyond the LOD distance each tree is one camera-facing quad (all of them in ONE
// InstancedMesh draw call) lit with the live sun / sky colours, so time of day still works.
// Near and far versions cross-fade with a screen-door dither that uses the same noise on
// both sides, so their coverage is exactly complementary: no popping, no double trees.
import * as THREE from 'three';

export const VIEWS = 8;
const CELL = 128;

/** Dither + LOD fade shared by the 3D trees and the billboards (GLSL). */
export const LOD_GLSL = /* glsl */`
float vegDither(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
`;

export function renderAtlas(renderer, geoms, names) {
  const rows = names.length;
  const rt = new THREE.WebGLRenderTarget(CELL * VIEWS, CELL * rows, { depthBuffer: true });
  rt.texture.generateMipmaps = true;
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  rt.texture.name = 'TreeAtlas';
  // the frustum is relative to the camera, so the camera sits at ground level and the
  // window spans y = -0.02 .. 1.02 (the models are unit height, base at y = 0)
  const cam = new THREE.OrthographicCamera(-0.5, 0.5, 1.02, -0.02, 0.01, 10);
  cam.position.set(0, 0, 5);
  cam.lookAt(0, 0, 0);
  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    vertexShader: /* glsl */`
      varying vec4 vC; varying vec3 vN;
      void main() { vC = color; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec4 vC; varying vec3 vN;
      void main() {
        float shade = 0.3 + 0.7 * max(dot(normalize(vN), normalize(vec3(0.35, 0.85, 0.4))), 0.0);
        gl_FragColor = vec4(shade, vC.a, 0.0, 1.0);
      }`,
  });
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(undefined, mat);
  scene.add(mesh);

  const prevRT = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevAuto = renderer.autoClear;
  const prevShadow = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.autoClear = false;
  names.forEach((name, row) => {
    mesh.geometry = geoms[name];
    for (let k = 0; k < VIEWS; k++) {
      // view k sees the model from angle k * 45 deg around +Y
      mesh.rotation.y = -k * (Math.PI * 2 / VIEWS);
      rt.viewport.set(k * CELL, row * CELL, CELL, CELL);
      renderer.setRenderTarget(rt);
      renderer.clearDepth();
      renderer.render(scene, cam);
    }
  });
  rt.viewport.set(0, 0, rt.width, rt.height);
  renderer.setRenderTarget(prevRT);
  renderer.setClearColor(prevColor, prevAlpha);
  renderer.autoClear = prevAuto;
  renderer.shadowMap.autoUpdate = prevShadow;
  mat.dispose();
  return { texture: rt.texture, rows, target: rt };
}

/**
 * @param {object} p
 * @param {ReturnType<typeof renderAtlas>} p.atlas
 * @param {{x:number,z:number,height:number,widen:number,yaw:number,row:number,color:THREE.Color}[]} p.items
 * @param {object} p.uniforms   shared vegetation uniforms (uTime, uWind, uLodFar, uLodBand, lights, haze)
 */
export function createBillboards({ atlas, items, uniforms }) {
  const quad = new THREE.PlaneGeometry(1, 1);
  quad.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('uv', quad.attributes.uv);
  const n = items.length;
  const pos = new Float32Array(n * 3), size = new Float32Array(n * 2), meta = new Float32Array(n * 2), col = new Float32Array(n * 3);
  items.forEach((it, i) => {
    pos.set([it.x, 0, it.z], i * 3);
    size.set([it.height, it.widen], i * 2);
    meta.set([it.row, it.yaw], i * 2);
    col.set([it.color.r, it.color.g, it.color.b], i * 3);
  });
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 3));
  geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 2));
  geo.setAttribute('iMeta', new THREE.InstancedBufferAttribute(meta, 2));
  geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(col, 3));
  geo.instanceCount = n;

  const mat = new THREE.ShaderMaterial({
    fog: true,
    // fog uniforms are merged (cloned); the atlas is added afterwards because cloning
    // nulls render-target textures
    uniforms: { ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), uAtlas: { value: atlas.texture }, uRows: { value: atlas.rows } },
    vertexShader: /* glsl */`
      #include <common>
      #include <fog_pars_vertex>
      attribute vec3 iPos; attribute vec2 iSize; attribute vec2 iMeta; attribute vec3 iColor;
      uniform float uRows, uTime, uWind, uLodFar, uLodBand;
      varying vec2 vUv; varying vec3 vColor; varying float vFade; varying float vDist;
      void main() {
        vec3 toCam = cameraPosition - iPos;
        float dist = length(toCam);
        vFade = clamp((dist - (uLodFar - uLodBand)) / uLodBand, 0.0, 1.0);   // 0 near -> 1 far
        vec2 d = normalize(toCam.xz + vec2(1e-4));
        vec3 right = vec3(d.y, 0.0, -d.x);
        float h = iSize.x, w = iSize.x * iSize.y;
        float sway = (sin(uTime * 1.3 + iPos.x * 0.11 + iPos.z * 0.13) + 0.4 * sin(uTime * 2.7 + iPos.x * 0.3)) * uWind;
        vec3 p = iPos + right * (position.x * w + sway * h * position.y * position.y) + vec3(0.0, position.y * h, 0.0);
        if (vFade <= 0.0) p = iPos;                                   // fully near: collapse the quad
        float ang = atan(toCam.x, toCam.z) - iMeta.y;
        float view = mod(floor(ang / (6.2831853 / ${VIEWS}.0) + 0.5), ${VIEWS}.0);
        vUv = (vec2(view, iMeta.x) + uv) / vec2(${VIEWS}.0, uRows);
        vColor = iColor;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
        #ifdef USE_FOG
          vFogDepth = -mv.z;
        #endif
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <fog_pars_fragment>
      ${LOD_GLSL}
      uniform sampler2D uAtlas;
      uniform vec3 uSunColor, uHemiSky, uBark, uHazeColor;
      uniform float uHazeDensity;
      varying vec2 vUv; varying vec3 vColor; varying float vFade; varying float vDist;
      void main() {
        vec4 a = texture2D(uAtlas, vUv);
        if (a.a < 0.5) discard;
        if (vegDither(gl_FragCoord.xy) > vFade) discard;           // complementary to the 3D tree
        vec3 base = mix(uBark, vColor, step(0.5, a.g));
        vec3 col = base * RECIPROCAL_PI * (uHemiSky * 0.8 + uSunColor * a.r);
        float k = 1.0 - exp(-uHazeDensity * vDist);
        col = mix(col, mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), uHazeColor, 0.5), k * 0.65);
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
  });
  // the vegetation module owns these; sharing the objects keeps one update for everything
  for (const k of ['uTime', 'uWind', 'uLodFar', 'uLodBand', 'uSunColor', 'uHemiSky', 'uBark', 'uHazeColor', 'uHazeDensity']) mat.uniforms[k] = uniforms[k];

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'tree-billboards';
  mesh.frustumCulled = false;   // spans the whole map; the vertex shader collapses near ones
  return mesh;
}
