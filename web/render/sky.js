// Time-of-day controller: one value t in [0, 1] drives the sun, lights, sky, fog,
// exposure, aerial haze, window glow and the LUT blend. Keyframes are the three
// presets; anything between them is interpolated.
import * as THREE from 'three';

// azimuth: degrees clockwise from north; elevation: degrees above the horizon
export const PRESETS = [
  {
    name: 'morning', label: 'Subah', t: 0.15,
    az: 105, el: 16, sun: 0xffcf9e, sunI: 2.3,
    hemiSky: 0xc4d6ee, hemiGround: 0x7b6e5c, hemiI: 1.25,
    fog: 0xd6d4cf, fogDensity: 0.0016, exposure: 0.68,
    turbidity: 9, rayleigh: 2.4, mie: 0.009, mieG: 0.82, night: 0, bloom: 6.0,
  },
  {
    name: 'noon', label: 'Dopahar', t: 0.5,
    az: 215, el: 52, sun: 0xfff1d6, sunI: 3.4,
    hemiSky: 0xcfe3ff, hemiGround: 0x8a7f66, hemiI: 1.5,
    fog: 0xc9d6e2, fogDensity: 0.00065, exposure: 0.55,
    turbidity: 6, rayleigh: 1.6, mie: 0.006, mieG: 0.8, night: 0, bloom: 6.5,
  },
  {
    name: 'evening', label: 'Shaam', t: 0.88,
    az: 252, el: 6, sun: 0xff9550, sunI: 1.7,
    hemiSky: 0x9aa7cc, hemiGround: 0x6b5446, hemiI: 1.3,
    fog: 0xd8a888, fogDensity: 0.0011, exposure: 0.95,
    turbidity: 10, rayleigh: 3.2, mie: 0.012, mieG: 0.86, night: 1, bloom: 2.6,
  },
];

const ca = new THREE.Color(), cb = new THREE.Color();
const lerp = (a, b, k) => a + (b - a) * k;

/**
 * @param {object} p
 * @param {THREE.Scene} p.scene        scene.fog becomes FogExp2
 * @param {import('three/addons/objects/Sky.js').Sky} p.sky
 * @param {THREE.DirectionalLight} p.sun
 * @param {THREE.HemisphereLight} p.hemi
 * @param {THREE.WebGLRenderer} p.renderer
 * @param {THREE.Vector3} p.sunDir     mutated in place (shadows, god rays read it)
 * @param {object} p.shared            G-buffer shared uniforms (aerial haze, window glow)
 * @param {(w: Record<string, number>) => void} p.setLutWeights
 * @param {(v: number) => void} [p.setBloomThreshold]
 * @param {(t: number) => void} [p.onChange]   after every change (sky environment, headlights)
 */
export function createTimeOfDay({ scene, sky, sun, hemi, renderer, sunDir, shared, setLutWeights, setBloomThreshold, onChange }) {
  scene.fog = new THREE.FogExp2(PRESETS[1].fog, PRESETS[1].fogDensity);
  let current = -1;

  function segment(t) {
    if (t <= PRESETS[0].t) return [PRESETS[0], PRESETS[0], 0];
    for (let i = 0; i < PRESETS.length - 1; i++) {
      const a = PRESETS[i], b = PRESETS[i + 1];
      if (t <= b.t) return [a, b, (t - a.t) / (b.t - a.t)];
    }
    const last = PRESETS[PRESETS.length - 1];
    return [last, last, 0];
  }

  function set(t) {
    t = THREE.MathUtils.clamp(t, 0, 1);
    if (Math.abs(t - current) < 1e-4) return;
    current = t;
    const [a, b, k] = segment(t);
    const s = THREE.MathUtils.smoothstep(k, 0, 1);
    const az = THREE.MathUtils.degToRad(lerp(a.az, b.az, s));
    const el = THREE.MathUtils.degToRad(lerp(a.el, b.el, s));
    // x = east, y = up, z = south
    sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    sky.material.uniforms.sunPosition.value.copy(sunDir);

    sun.color.copy(ca.set(a.sun)).lerp(cb.set(b.sun), s);
    sun.intensity = lerp(a.sunI, b.sunI, s);
    hemi.color.copy(ca.set(a.hemiSky)).lerp(cb.set(b.hemiSky), s);
    hemi.groundColor.copy(ca.set(a.hemiGround)).lerp(cb.set(b.hemiGround), s);
    hemi.intensity = lerp(a.hemiI, b.hemiI, s);

    scene.fog.color.copy(ca.set(a.fog)).lerp(cb.set(b.fog), s);
    scene.fog.density = lerp(a.fogDensity, b.fogDensity, s);
    shared.uAerialColor.value.copy(scene.fog.color);
    shared.uAerialDensity.value = scene.fog.density * 0.5;
    shared.uNight.value = lerp(a.night, b.night, s);
    renderer.toneMappingExposure = lerp(a.exposure, b.exposure, s);

    const u = sky.material.uniforms;
    u.turbidity.value = lerp(a.turbidity, b.turbidity, s);
    u.rayleigh.value = lerp(a.rayleigh, b.rayleigh, s);
    u.mieCoefficient.value = lerp(a.mie, b.mie, s);
    u.mieDirectionalG.value = lerp(a.mieG, b.mieG, s);

    const w = { morning: 0, noon: 0, evening: 0 };
    w[a.name] += 1 - s;
    w[b.name] += s;
    setLutWeights(w);
    setBloomThreshold?.(lerp(a.bloom, b.bloom, s));
    onChange?.(t);
  }

  function cycle() {
    // L: jump to the next preset after the current time
    const next = PRESETS.find((p) => p.t > current + 1e-3) || PRESETS[0];
    set(next.t);
    return next;
  }

  return {
    set, cycle, presets: PRESETS,
    get t() { return current; },
    get label() {
      let best = PRESETS[0];
      for (const p of PRESETS) if (Math.abs(p.t - current) < Math.abs(best.t - current)) best = p;
      return best.label;
    },
  };
}
