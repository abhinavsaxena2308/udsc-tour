// Nudge PBR toward illustration without leaving it: one traversal, driven by a table keyed
// on the material names tools/build_map.py writes. Tune here, live, against the outlines;
// nothing is baked into the Blender build.
//
// Also provides a soft sky environment (PMREM from the live Sky) so shaded facades keep
// some colour instead of going muddy; it is rebuilt when the time of day changes.
import * as THREE from 'three';

// [pattern, { roughness: [min, max], metalness, envMapIntensity }]  first match wins
export const MATERIAL_TABLE = [
  [/^wall_glass$/, { roughness: [0.25, 0.4], metalness: 0.15, envMapIntensity: 0.9 }],
  [/^wall_/, { roughness: [0.6, 0.85], metalness: 0, envMapIntensity: 0.45 }],
  [/^(roof|parapet)/, { roughness: [0.7, 0.85], metalness: 0, envMapIntensity: 0.35 }],
  [/^(road|footpath|sidewalk|kerb|road_marking)/, { roughness: [0.55, 0.85], metalness: 0, envMapIntensity: 0.3 }],
  [/^water$/, null],                                   // left as is; Phase 5 replaces the water
  [/./, { metalness: 0, envMapIntensity: 0.3 }],       // ground, parks, tanks, everything else
];

const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));

/** Apply the table to every material under `root`; returns how many were touched. */
export function flattenMaterials(root, table = MATERIAL_TABLE) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m?.isMeshStandardMaterial || m.userData.flattened) continue;
      const rule = table.find(([re]) => re.test(m.name));
      m.userData.flattened = true;
      if (!rule || !rule[1]) continue;
      const r = rule[1];
      if (r.roughness) m.roughness = clamp(m.roughness, r.roughness);
      if (r.metalness !== undefined) m.metalness = r.metalness;
      if (r.envMapIntensity !== undefined) m.envMapIntensity = r.envMapIntensity;
      n++;
    }
  });
  return n;
}

/** Soften normal maps (the character's) by `k`. */
export function softenNormals(root, k = 0.7) {
  root.traverse((o) => {
    const m = o.material;
    if (m?.normalMap && !m.userData.normalsSoftened) { m.normalScale.multiplyScalar(k); m.userData.normalsSoftened = true; }
  });
}

/**
 * scene.environment from the Sky, rebuilt on demand (debounced). The Sky mesh is drawn into
 * a private scene that shares its geometry and material, so its uniforms stay in sync.
 */
export function createSkyEnvironment(renderer, scene, sky, intensity = 0.1) {
  // the Sky shader's raw radiance is ~2-7 (before exposure), far brighter than the lights,
  // so the environment is scaled down hard: it should only lift shadowed facades
  scene.environmentIntensity = intensity;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(sky.geometry, sky.material).copy(sky, false));
  let rt = null, timer = 0;
  function rebuild() {
    const next = pmrem.fromScene(envScene, 0, 0.5, 30000);
    scene.environment = next.texture;
    rt?.dispose();
    rt = next;
  }
  rebuild();
  return {
    /** call when the sky changes; rebuilds at most every 250 ms */
    invalidate() { clearTimeout(timer); timer = setTimeout(rebuild, 250); },
    rebuild,
  };
}
