// Post-processing chain (pmndrs/postprocessing on three r187).
//
//   1. GBufferOutlinePass  scene -> MRT (colour + info + depth), half-res ambient occlusion from
//                          that depth + normal (no second scene pass), then ink outlines
//                          ('toon' look) or none ('real' look, the default)
//   2. GodRaysEffect       sun shafts (high tier)
//   3. DepthOfFieldEffect  off unless photo mode / intro asks for it
//   4. Bloom -> ToneMapping (ACES) -> LUT   bloom on HDR, LUT on display-referred colour
//   5. SMAA on 'high'; FXAA on 'mid' and 'low' (SMAA's three passes cost ~1.5 ms on an iGPU)
//
// Tier 'mid' drops god rays. Tier 'low' skips the G-buffer and outlines entirely:
// plain RenderPass, tone mapping + LUT, FXAA.
import * as THREE from 'three';
import {
  EffectComposer, Pass, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  LUT3DEffect, LookupTexture, SMAAEffect, SMAAPreset, FXAAEffect, GodRaysEffect, KernelSize,
  DepthOfFieldEffect, Effect, BlendFunction,
} from 'postprocessing';
import { CATEGORY } from './gbuffer.js';

const OUTLINE_FRAG = /* glsl */`
#include <packing>
precision highp float;
precision highp sampler2D;
uniform sampler2D tColor;
uniform sampler2D tInfo;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float cameraNear;
uniform float cameraFar;
uniform float uOutlineThickness;
uniform vec3 uOutlineColor;
uniform vec2 uOutlineFade;
uniform float uOutlineScale;
uniform float uSmoothMargin;
uniform vec3 uDepthRange;     // relative 2nd-derivative depth threshold near / mid / far
uniform vec2 uNormalRange;    // 1 - dot(n0, n1) smoothstep range
uniform vec3 uEdgeWeights;    // id, depth, normal (the id term separates coplanar buildings)
uniform float uOutlineStrength;
uniform sampler2D tAO;
uniform float uAoStrength;
varying vec2 vUv;

// architectural lines only: buildings, roofs (and the player / autos). Terrain, water,
// vegetation, sky and UI pixels never draw a line.
bool inks(float cat) {
	return abs(cat - ${CATEGORY.building.toFixed(1)}) < 0.5 || abs(cat - ${CATEGORY.roof.toFixed(1)}) < 0.5 || abs(cat - ${CATEGORY.actor.toFixed(1)}) < 0.5;
}
bool isVeg(float cat) { return abs(cat - ${CATEGORY.veg.toFixed(1)}) < 0.5; }
bool isUi(float cat) { return abs(cat - ${CATEGORY.ui.toFixed(1)}) < 0.5; }
// integer texel fetches: the same texels at any DPR, so no shimmer when the resolution changes
float linDepthAt(ivec2 p) { return -perspectiveDepthToViewZ(texelFetch(tDepth, p, 0).r, cameraNear, cameraFar); }
vec3 decodeN(vec2 xy) { return vec3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))); }

void main() {
	ivec2 pc = ivec2(gl_FragCoord.xy);
	vec4 col = texelFetch(tColor, pc, 0);
	vec4 iC = texelFetch(tInfo, pc, 0);
	float catC = iC.z;
	// ambient occlusion: everything but the sky and the overlay; foliage takes it softer
	if (uAoStrength > 0.0 && catC > 0.5 && !isUi(catC)) {
		float ao = texture2D(tAO, vUv).r;
		col.rgb *= mix(1.0, ao, uAoStrength * (isVeg(catC) ? 0.6 : 1.0));
	}
	// alpha carries the bloom selection to the bloom pass: only buildings (lit windows,
	// glass) and actors (headlights) may bloom, never the sky or the ground
	if (!inks(catC)) { gl_FragColor = vec4(col.rgb, 0.0); return; }
	if (uOutlineStrength <= 0.0) { gl_FragColor = vec4(col.rgb, 1.0); return; }
	float dC = linDepthAt(pc);

	// thickness is defined in pixels at 1080p and rounded to whole texels
	int px = max(1, int(floor(uOutlineThickness * uOutlineScale * uResolution.y / 1080.0 + 0.5)));
	ivec2 lim = ivec2(uResolution) - 1;
	ivec2 offs[4];
	offs[0] = ivec2(-px, 0); offs[1] = ivec2(px, 0); offs[2] = ivec2(0, -px); offs[3] = ivec2(0, px);

	float d[4];
	float eNormal = 0.0, eId = 0.0, farther = 0.0;
	vec3 nC = decodeN(iC.xy);
	for (int i = 0; i < 4; i++) {
		ivec2 q = clamp(pc + offs[i], ivec2(0), lim);
		vec4 iN = texelFetch(tInfo, q, 0);
		d[i] = linDepthAt(q);
		// a tree or label in FRONT of this wall is not this wall's edge: ignore that neighbour
		if ((isVeg(iN.z) || isUi(iN.z)) && d[i] < dC) { d[i] = dC; continue; }
		farther = max(farther, d[i] - dC);
		if (abs(iN.z - catC) > 0.5 && d[i] >= dC * 0.999) eId = 1.0;              // building vs sky/ground/tree behind
		else if (abs(iN.z - catC) < 0.5 && abs(iN.w - iC.w) > 0.0004) eId = 1.0;    // two buildings sharing a wall plane
		if (inks(iN.z)) eNormal = max(eNormal, 1.0 - dot(nC, decodeN(iN.xy)));
	}
	// second derivative of linear depth is zero on any plane; only count it where something
	// lies behind this pixel, so each silhouette is drawn once, on the near side
	float dd = max(abs(d[0] + d[1] - 2.0 * dC), abs(d[2] + d[3] - 2.0 * dC)) / max(dC, 1e-3);
	float thr = mix(uDepthRange.x, uDepthRange.y, smoothstep(5.0, 60.0, dC));
	thr = mix(thr, uDepthRange.z, smoothstep(60.0, 400.0, dC));
	float eDepth = farther > 0.0 ? smoothstep(thr, thr * (1.0 + 4.0 * uSmoothMargin), dd) : 0.0;
	float eN = smoothstep(uNormalRange.x, uNormalRange.y, eNormal);

	float e = max(eId * uEdgeWeights.x, max(eDepth * uEdgeWeights.y, eN * uEdgeWeights.z));
	float fade = 1.0 - smoothstep(uOutlineFade.x, uOutlineFade.y, dC);
	col.rgb = mix(col.rgb, uOutlineColor, e * fade * uOutlineStrength);
	gl_FragColor = vec4(col.rgb, 1.0);
}`;

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`;

// Scalable ambient obscurance (McGuire et al. 2012) at half resolution, from the G-buffer's
// depth and view-space normals: a golden-angle spiral of samples within uAoRadius metres,
// rotated per pixel. .r = AO, .g = linear depth for the bilateral blur.
const AO_FRAG = /* glsl */`
#include <packing>
precision highp float;
precision highp sampler2D;
uniform sampler2D tDepth;
uniform sampler2D tInfo;
uniform vec2 uFullRes;
uniform vec2 uProj;            // tan(fov / 2) * aspect, tan(fov / 2)
uniform float cameraNear;
uniform float cameraFar;
uniform float uAoRadius;
uniform float uAoIntensity;
uniform float uAoBias;
float linDepth(ivec2 p) { return -perspectiveDepthToViewZ(texelFetch(tDepth, p, 0).r, cameraNear, cameraFar); }
vec3 viewPos(ivec2 p, float d) { vec2 ndc = (vec2(p) + 0.5) / uFullRes * 2.0 - 1.0; return vec3(ndc * uProj * d, -d); }
vec3 decodeN(vec2 xy) { return vec3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))); }
void main() {
	ivec2 pc = ivec2(gl_FragCoord.xy) * 2;
	vec4 info = texelFetch(tInfo, pc, 0);
	float d = linDepth(pc);
	if (info.z < 0.5 || abs(info.z - ${CATEGORY.ui.toFixed(1)}) < 0.5 || d > 400.0) { gl_FragColor = vec4(1.0, d, 0.0, 1.0); return; }
	vec3 P = viewPos(pc, d);
	vec3 N = decodeN(info.xy);
	float rPx = clamp(uAoRadius / (d * uProj.y) * uFullRes.y * 0.5, 2.0, 48.0);
	float ang = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
	float r2 = uAoRadius * uAoRadius, sum = 0.0;
	ivec2 lim = ivec2(uFullRes) - 1;
	for (int i = 0; i < 12; i++) {
		float t = (float(i) + 0.5) / 12.0;
		float a = ang + float(i) * 2.39996323;
		ivec2 q = clamp(pc + ivec2(vec2(cos(a), sin(a)) * t * rPx), ivec2(0), lim);
		vec3 v = viewPos(q, linDepth(q)) - P;
		float vv = dot(v, v);
		sum += max(0.0, 1.0 - vv / r2) * max(0.0, dot(v, N) - uAoBias * d) / (vv + 0.02);
	}
	// right in front of the lens the sample disc covers half the screen: fade AO out there
	float nearFade = smoothstep(1.0, 3.0, d);
	gl_FragColor = vec4(clamp(1.0 - uAoIntensity * nearFade * sum / 12.0, 0.0, 1.0), d, 0.0, 1.0);
}`;

// 4x4 depth-aware box blur of the half-res AO (keeps the occlusion off the far side of edges)
const AO_BLUR_FRAG = /* glsl */`
precision highp float;
precision highp sampler2D;
uniform sampler2D tAO;
uniform vec2 uAoRes;
void main() {
	ivec2 pc = ivec2(gl_FragCoord.xy);
	float dC = texelFetch(tAO, pc, 0).g;
	float sum = 0.0, wsum = 0.0;
	ivec2 lim = ivec2(uAoRes) - 1;
	for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
		vec2 s = texelFetch(tAO, clamp(pc + ivec2(x, y), ivec2(0), lim), 0).rg;
		float w = exp(-abs(s.g - dC) / (0.03 * dC + 0.05));
		sum += s.r * w; wsum += w;
	}
	gl_FragColor = vec4(sum / max(wsum, 1e-4), dC, 0.0, 1.0);
}`;

class GBufferOutlinePass extends Pass {
  constructor(world, camera, timer) {
    super('GBufferOutlinePass');
    this.world = world;
    this.worldCamera = camera;
    this.timer = timer;
    this.needsSwap = true;
    this.rt = new THREE.WebGLRenderTarget(1, 1, {
      count: 2, type: THREE.HalfFloatType,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType),
    });
    this.rt.textures[0].name = 'GBuffer.Color';
    this.rt.textures[1].name = 'GBuffer.Info';
    for (const t of this.rt.textures) { t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; }
    this.uniforms = {
      tColor: { value: this.rt.textures[0] }, tInfo: { value: this.rt.textures[1] }, tDepth: { value: this.rt.depthTexture },
      uTexel: { value: new THREE.Vector2() }, uResolution: { value: new THREE.Vector2() },
      cameraNear: { value: camera.near }, cameraFar: { value: camera.far },
      uOutlineThickness: { value: 1.0 },
      uOutlineColor: { value: new THREE.Color(0x2b2f33) },
      uOutlineFade: { value: new THREE.Vector2(30, 350) },   // gone by ~350 m: the far skyline stays soft
      uOutlineScale: { value: 1.0 },
      uSmoothMargin: { value: 0.2 },
      uEdgeWeights: { value: new THREE.Vector3(1.0, 0.75, 0.6) },
      uDepthRange: { value: new THREE.Vector3(0.08, 0.05, 0.03) },
      uNormalRange: { value: new THREE.Vector2(0.25, 0.45) },
      uOutlineStrength: { value: 0.85 },
      tAO: { value: null }, uAoStrength: { value: 0 },
    };
    // ambient occlusion targets (half resolution) and their materials
    const aoTarget = () => {
      const t = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
      t.texture.generateMipmaps = false;
      return t;
    };
    this.aoRT = aoTarget();
    this.aoBlurRT = aoTarget();
    this.aoBlurRT.texture.minFilter = this.aoBlurRT.texture.magFilter = THREE.LinearFilter;
    this.uniforms.tAO.value = this.aoBlurRT.texture;
    this.aoUniforms = {
      tDepth: this.uniforms.tDepth, tInfo: this.uniforms.tInfo, uFullRes: this.uniforms.uResolution,
      uProj: { value: new THREE.Vector2(1, 1) }, cameraNear: this.uniforms.cameraNear, cameraFar: this.uniforms.cameraFar,
      uAoRadius: { value: 2.4 }, uAoIntensity: { value: 1.8 }, uAoBias: { value: 0.0015 },
    };
    this.aoMaterial = new THREE.ShaderMaterial({ name: 'AOMaterial', uniforms: this.aoUniforms, vertexShader: FS_VERT, fragmentShader: AO_FRAG, depthTest: false, depthWrite: false });
    this.aoBlurUniforms = { tAO: { value: this.aoRT.texture }, uAoRes: { value: new THREE.Vector2(1, 1) } };
    this.aoBlurMaterial = new THREE.ShaderMaterial({ name: 'AOBlurMaterial', uniforms: this.aoBlurUniforms, vertexShader: FS_VERT, fragmentShader: AO_BLUR_FRAG, depthTest: false, depthWrite: false });
    this.outlineMaterial = new THREE.ShaderMaterial({
      glslVersion: null,
      name: 'OutlineMaterial', uniforms: this.uniforms, vertexShader: FS_VERT, fragmentShader: OUTLINE_FRAG,
      depthTest: false, depthWrite: false,
    });
    this.fullscreenMaterial = this.outlineMaterial;
  }

  get depthTexture() { return this.rt.depthTexture; }

  render(renderer, inputBuffer, outputBuffer) {
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    this.timer.begin('scene');
    renderer.render(this.world, this.worldCamera);
    this.timer.end('scene');
    this.uniforms.cameraNear.value = this.worldCamera.near;
    this.uniforms.cameraFar.value = this.worldCamera.far;
    if (this.uniforms.uAoStrength.value > 0) {
      const c = this.worldCamera, ty = Math.tan(THREE.MathUtils.degToRad(c.fov) / 2);
      this.aoUniforms.uProj.value.set(ty * c.aspect, ty);
      this.fullscreenMaterial = this.aoMaterial;
      renderer.setRenderTarget(this.aoRT);
      renderer.render(this.scene, this.camera);
      this.fullscreenMaterial = this.aoBlurMaterial;
      renderer.setRenderTarget(this.aoBlurRT);
      renderer.render(this.scene, this.camera);
      this.fullscreenMaterial = this.outlineMaterial;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }

  setSize(w, h) {
    this.rt.setSize(w, h);
    const hw = Math.max(1, Math.ceil(w / 2)), hh = Math.max(1, Math.ceil(h / 2));
    this.aoRT.setSize(hw, hh);
    this.aoBlurRT.setSize(hw, hh);
    this.aoBlurUniforms.uAoRes.value.set(hw, hh);
    this.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.uniforms.uResolution.value.set(w, h);
  }

  dispose() { super.dispose(); this.rt.dispose(); this.aoRT.dispose(); this.aoBlurRT.dispose(); }
}

// --------------------------------------------------------------- GPU timer (EXT_disjoint_timer_query_webgl2)
function createTimer(gl) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const pending = [], sums = {}, counts = {};
  let active = false, open = null, only = null;
  return {
    supported: !!ext,
    start() { active = !!ext; for (const k in sums) { sums[k] = 0; counts[k] = 0; } },
    stop() { active = false; },
    // timer queries cannot nest, so each frame measures exactly one label (see post.render)
    only(label) { only = label; },
    begin(label) {
      if (!active || open || label !== only) return;
      const q = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      open = { q, label };
    },
    end(label) {
      if (!open || open.label !== label) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(open);
      open = null;
    },
    poll() {
      if (!ext) return;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      for (let i = pending.length - 1; i >= 0; i--) {
        const { q, label } = pending[i];
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) continue;
        if (!disjoint) {
          sums[label] = (sums[label] || 0) + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
          counts[label] = (counts[label] || 0) + 1;
        }
        gl.deleteQuery(q);
        pending.splice(i, 1);
      }
    },
    result() {
      const r = {};
      for (const k in sums) r[k] = counts[k] ? +(sums[k] / counts[k]).toFixed(3) : null;
      r.samples = Math.min(...Object.values(counts).concat([Infinity]));
      return r;
    },
  };
}

// --------------------------------------------------------------- LUTs
async function loadStripLUT(url, size = 32) {
  const img = await createImageBitmap(await (await fetch(url)).blob());
  const c = new OffscreenCanvas(img.width, img.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, img.width, img.height).data;
  const out = new Float32Array(size * size * size * 4);
  for (let b = 0; b < size; b++) for (let gg = 0; gg < size; gg++) for (let r = 0; r < size; r++) {
    const s = (gg * img.width + b * size + r) * 4;
    const d = ((b * size + gg) * size + r) * 4;
    out[d] = px[s] / 255; out[d + 1] = px[s + 1] / 255; out[d + 2] = px[s + 2] / 255; out[d + 3] = 1;
  }
  return out;
}

/**
 * @param {object} p
 * @param {THREE.WebGLRenderer} p.renderer
 * @param {THREE.Scene} p.scene
 * @param {THREE.PerspectiveCamera} p.camera
 * @param {THREE.Vector3} p.sunDir   shared, mutated by the time-of-day controller
 * @param {'low'|'mid'|'high'} p.tier
 * @param {Record<string,string>} p.lutUrls  { morning, noon, evening }
 * @param {'real'|'toon'} [p.look]  'real' (default): no ink lines, a light grade, ambient
 *   occlusion. 'toon': the illustrated look (ink outlines, the grade at 70 %, no AO).
 */
export async function createPost({ renderer, scene, camera, sunDir, tier, lutUrls, look = 'real' }) {
  renderer.toneMapping = THREE.NoToneMapping;   // tone mapping now runs in the chain, after bloom
  renderer.info.autoReset = false;              // count draw calls over the whole frame, not the last pass
  const gl = renderer.getContext();
  const timer = createTimer(gl);
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });

  const names = Object.keys(lutUrls);
  const lutData = Object.fromEntries(await Promise.all(names.map(async (k) => [k, await loadStripLUT(lutUrls[k])])));
  const lut = new LookupTexture(new Float32Array(lutData.noon), 32);
  lut.type = THREE.FloatType;
  // hardware trilinear filtering: tetrahedral interpolation cost ~0.3 ms for no visible gain on these smooth grades
  const lutEffect = new LUT3DEffect(lut, { tetrahedralInterpolation: false });
  // a grade, not a replacement for lighting: at full strength it flattens the sky scattering
  lutEffect.blendMode.opacity.value = look === 'toon' ? 0.7 : 0.25;
  const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });

  let gbuffer = null, godRays = null, dof = null, sunMesh = null, godRaysOn = true;
  const passes = {};
  if (tier === 'low') {
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(passes.grade = new EffectPass(camera, toneMapping, lutEffect));
    composer.addPass(passes.aa = new EffectPass(camera, new FXAAEffect()));
  } else {
    gbuffer = new GBufferOutlinePass(scene, camera, timer);
    if (look !== 'toon') {
      gbuffer.uniforms.uOutlineStrength.value = 0;
      gbuffer.uniforms.uAoStrength.value = 0.85;
    }
    composer.addPass(gbuffer);
    if (tier === 'high') {
      // god rays need a light-source mesh; it is rendered only by the effect, never in the scene
      sunMesh = new THREE.Mesh(new THREE.SphereGeometry(60, 16, 8),
        new THREE.MeshBasicMaterial({ color: 0xfff0d0, transparent: true, depthWrite: false, fog: false }));
      sunMesh.frustumCulled = false;
      godRays = new GodRaysEffect(camera, sunMesh, {
        // quarter resolution: the shafts are soft anyway, and full/half res cost ~4.6 ms on an iGPU
        kernelSize: KernelSize.VERY_SMALL, resolutionScale: 0.25, samples: 32, density: 0.94, decay: 0.92,
        weight: 0.32, exposure: 0.45, clampMax: 0.9, blur: true,
      });
      composer.addPass(passes.godRays = new EffectPass(camera, godRays));
    }
    dof = new DepthOfFieldEffect(camera, { worldFocusDistance: 12, worldFocusRange: 25, bokehScale: 2.5, resolutionScale: 0.5 });
    composer.addPass(passes.dof = new EffectPass(camera, dof));
    passes.dof.enabled = false;
    // threshold is in scene-referred HDR (before exposure): the noon sky reaches ~4, sunlit
    // walls ~0.5, the sun disc and lit windows far more. The time-of-day controller moves it.
    const bloom = new BloomEffect({
      mipmapBlur: true, levels: 5, resolutionScale: 0.5,
      luminanceThreshold: 6.0, luminanceSmoothing: 0.5, intensity: 0.8, radius: 0.7,
    });
    // selective bloom without re-rendering the scene: the luminance pass is masked by the
    // input alpha, which the outline pass sets to 1 only on building / actor pixels
    const lm = bloom.luminanceMaterial;
    lm.fragmentShader = lm.fragmentShader.replace('float mask=1.0;', 'float mask=texel.a;').replace('mask=smoothstep(', 'mask*=smoothstep(');
    lm.needsUpdate = true;
    // the bloom mask lives in alpha up to here; make the frame opaque again after grading
    const opaque = new Effect('OpaqueAlpha', 'void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = vec4(inputColor.rgb, 1.0); }', { blendFunction: BlendFunction.SET });
    composer.addPass(passes.grade = new EffectPass(camera, bloom, toneMapping, lutEffect, opaque));
    passes.bloom = bloom;
    const aa = tier === 'high' ? new SMAAEffect({ preset: SMAAPreset.HIGH }) : new FXAAEffect();
    composer.addPass(passes.aa = new EffectPass(camera, aa));
    // the composer gives depth-reading passes its own (empty) depth copy; point them at the G-buffer's
    for (const p of [passes.godRays, passes.dof]) p?.setDepthTexture(gbuffer.depthTexture);
  }

  const lutWeights = { morning: 0, noon: 1, evening: 0 };
  function setLutWeights(w) {
    let same = true;
    for (const k of names) { if (Math.abs((w[k] || 0) - lutWeights[k]) > 1e-3) same = false; }
    if (same) return;
    Object.assign(lutWeights, w);
    const out = lut.image.data;
    out.fill(0);
    for (const k of names) {
      const wk = lutWeights[k] || 0;
      if (!wk) continue;
      const src = lutData[k];
      for (let i = 0; i < out.length; i++) out[i] += src[i] * wk;
    }
    lut.needsUpdate = true;
  }

  function setSize(w, h) { composer.setSize(w, h, false); }

  const fwd = new THREE.Vector3();
  let frameNo = 0;
  function render(dt) {
    renderer.info.reset();
    // alternate frames: time the whole chain, then the scene draw alone; post = total - scene
    timer.only(++frameNo % 2 ? 'total' : 'scene');
    if (sunMesh) {
      sunMesh.position.copy(camera.position).addScaledVector(sunDir, 3000);
      // a light source behind the camera projects mirrored in front of it: fade the
      // shafts out as the sun leaves the view instead of drawing a ghost sun on the ground
      camera.getWorldDirection(fwd);
      const facing = THREE.MathUtils.smoothstep(fwd.dot(sunDir), 0.15, 0.55);
      passes.godRays.enabled = facing > 0.001 && godRaysOn;
      godRays.blendMode.opacity.value = facing;
    }
    timer.begin('total');
    composer.render(dt);
    timer.end('total');
    timer.poll();
  }

  /** Average GPU ms over n frames: { scene, total, post } (post = total - scene). */
  async function measureGpu(frames = 120) {
    if (!timer.supported) return { supported: false };
    timer.start();
    await new Promise((res) => {
      let n = 0;
      const tick = () => (++n >= frames ? res() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    });
    await new Promise((r) => setTimeout(r, 200));
    timer.poll();
    timer.stop();
    const r = timer.result();
    if (r.total != null && r.scene != null) r.post = +(r.total - r.scene).toFixed(3);
    return { supported: true, tier, ...r };
  }

  return {
    composer, render, setSize, setLutWeights, measureGpu, tier, look, passes, lut,
    ao: gbuffer ? gbuffer.aoUniforms : null,
    outline: gbuffer?.uniforms ?? null,
    get gbuffer() { return gbuffer; },
    setDOF(on, focus = 12, range = 25) {
      if (!passes.dof) return;
      passes.dof.enabled = on;
      dof.cocMaterial.worldFocusDistance = focus;
      dof.cocMaterial.worldFocusRange = range;
    },
    setGodRays(on) { godRaysOn = on; },
    setLutIntensity(v) { lutEffect.blendMode.opacity.value = v; },
    setBloomThreshold(v) { if (passes.bloom) passes.bloom.luminanceMaterial.threshold = v; },
  };
}
