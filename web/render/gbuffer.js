// G-buffer material patching.
//
// The scene is rendered into a 2-target render target (see post.js):
//   target 0  lit colour (HDR, linear)
//   target 1  "scene info": view-space normal .xy, surface category .z, object hash .w
//
// Every material that draws into the scene is patched here with onBeforeCompile so its
// fragment shader also writes `gInfo` (layout location 1). The same patch adds two
// world-feel touches that need per-material shader access:
//   - aerial perspective: distant surfaces desaturate and drift toward the haze colour
//   - lit windows: facade window panes glow at dusk (feeds the bloom pass)
import * as THREE from 'three';

export const CATEGORY = { sky: 0, building: 1, roof: 2, road: 3, water: 4, veg: 5, ground: 6, actor: 7, ui: 8 };

// Uniforms shared by every patched material: one update drives all of them.
export const shared = {
  uAerialColor: { value: new THREE.Color(0xc9d6e2) },
  uAerialDensity: { value: 0.0006 },
  uNight: { value: 0 },
  uWindowGlow: { value: new THREE.Color(1.0, 0.6, 0.28) },
};

// Window opening inside one facade tile, in glTF UV space (v grows downward), taken from
// the facade texture generator in tools/build_map.py (256 px tile).
const WINDOW_RECT = {
  standard: [62 / 256, 56 / 256, 194 / 256, 172 / 256],
  glass: [6 / 256, 10 / 256, 250 / 256, 236 / 256],
  arts: [0, 92 / 256, 1, 176 / 256],          // ribbon window (tools/build_map.py facade_arts)
  library: [52 / 256, 40 / 256, 204 / 256, 206 / 256],
  cafe: [70 / 256, 70 / 256, 186 / 256, 176 / 256],
  cafe_glass: [14 / 256, 12 / 256, 114 / 256, 244 / 256],   // glazed half of the two-bay repeat
};

const DECL_FRAG = `
layout(location = 1) out highp vec4 gInfo;
uniform float uSurface;
varying float vObjId;
uniform vec3 uAerialColor;
uniform float uAerialDensity;
uniform float uNight;
uniform vec3 uWindowGlow;
`;

/**
 * @param {THREE.Material} mat
 * @param {number} category  one of CATEGORY
 * @param {object} [o]
 * @param {'none'|'bid'|'instance'|'batch'} [o.id]  where the per-object id comes from
 * @param {number} [o.idOffset]     added to instance ids (keeps chunks distinct)
 * @param {number} [o.constantId]   id for whole-material objects (characters, autos)
 * @param {'standard'|'glass'|null} [o.windows]  facade window glow
 * @param {boolean} [o.aerial=true] aerial perspective (lit materials only)
 */
export function patchMaterial(mat, category, o = {}) {
  if (mat.userData.gbPatched) return mat;   // shared materials (e.g. auto wheels) are patched once
  mat.userData.gbPatched = true;
  const id = o.id || 'none';
  const windows = o.windows || null;
  const aerial = o.aerial !== false && !!(mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial);
  const lit = aerial;   // has a `normal` variable and vViewPosition
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    if (prev) prev(sh, renderer);
    sh.uniforms.uSurface = { value: category };
    Object.assign(sh.uniforms, shared);
    if (windows) sh.uniforms.uWinRect = { value: new THREE.Vector4(...WINDOW_RECT[windows]) };

    // ---- vertex: object id varying
    let idExpr = (o.constantId || 0).toFixed(1);
    let vdecl = 'varying float vObjId;\n';
    if (id === 'bid') { vdecl += 'attribute float _bid;\n'; idExpr = 'floor(_bid + 0.5)'; }
    if (id === 'instance') idExpr = `float(gl_InstanceID) + ${(o.idOffset || 0).toFixed(1)}`;
    if (id === 'batch') idExpr = `float(getIndirectIndex(gl_DrawID)) + ${((o.idOffset || 0) + 1).toFixed(1)}`;
    sh.vertexShader = vdecl + sh.vertexShader.replace(/void main\(\)\s*\{/, (m) => `${m}\n\tvObjId = ${idExpr};`);

    // ---- fragment
    let fs = DECL_FRAG + (windows ? 'uniform vec4 uWinRect;\n' : '') + sh.fragmentShader;
    if (windows && fs.includes('#include <emissivemap_fragment>')) {
      fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
	{
		// a pane is lit or dark per window cell (hashed with the building id), only at dusk
		vec2 wuv = fract(vMapUv);
		float inWin = step(uWinRect.x, wuv.x) * step(wuv.x, uWinRect.z) * step(uWinRect.y, wuv.y) * step(wuv.y, uWinRect.w);
		vec2 cell = floor(vMapUv) + vec2(vObjId * 1.37, vObjId * 0.71);
		float lit = step(0.62, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
		totalEmissiveRadiance += uWindowGlow * (inWin * lit * uNight * 3.0);
	}`);
    }
    if (aerial && fs.includes('#include <fog_fragment>')) {
      fs = fs.replace('#include <fog_fragment>', `{
		// aerial perspective on top of the fog term: distance desaturates and tints toward the haze
		float aerialK = 1.0 - exp(-uAerialDensity * length(vViewPosition));
		vec3 grey = vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
		gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(grey, uAerialColor, 0.5), aerialK * 0.65);
	}
	#include <fog_fragment>`);
    }
    const nrm = lit ? 'normalize(normal).xy' : 'vec2(0.0)';
    // object hash in (0,1): neighbours with different ids differ by far more than half-float precision
    // UI sprites are alpha-blended; alpha 1 makes the whole quad claim the info texel
    const write = category === CATEGORY.ui
      ? '\n\tgInfo = vec4(0.0, 0.0, uSurface, 1.0);\n}'
      : `\n\tgInfo = vec4(${nrm}, uSurface, vObjId > 0.5 ? fract(vObjId * 0.6180339887 + 0.13) : 0.0);\n}`;
    fs = fs.replace(/\}\s*$/, write);
    sh.fragmentShader = fs;
  };
  const key = `gb${category}|${id}|${o.idOffset || 0}|${o.constantId || 0}|${windows}|${aerial}`;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => key + (prevKey ? prevKey() : '');
  mat.needsUpdate = true;
  return mat;
}

/** The Sky shader writes sky id 0 and a zero normal. */
export function patchSky(skyMaterial) {
  skyMaterial.onBeforeCompile = (sh) => {
    sh.fragmentShader = 'layout(location = 1) out highp vec4 gInfo;\n' +
      sh.fragmentShader.replace(/\}\s*$/, '\n\tgInfo = vec4(0.0, 0.0, 0.0, 0.0);\n}');
  };
  skyMaterial.customProgramCacheKey = () => 'gbsky';
  skyMaterial.needsUpdate = true;
}

/** Category for a mesh of campus.glb, from the names build_map.py gives them. */
export function categoryForMapMesh(name) {
  if (/^(buildings|parapets|water_tanks|boundary)/.test(name)) return CATEGORY.building;
  if (/^roofs/.test(name)) return CATEGORY.roof;
  if (/^(roads|footpaths|sidewalks|kerbs|road_markings)/.test(name)) return CATEGORY.road;
  if (name === 'area_water') return CATEGORY.water;
  return CATEGORY.ground;   // ground plane + parks, pitches, parking, plazas
}
