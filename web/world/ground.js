// Ground: the flat beige plane and lawn polygons of campus.glb become dusty Delhi soil, dry
// grass, leaf litter under the trees, lawns by the buildings and red sandstone paving at their
// feet, as in the campus photos (docs/survey/BUILDINGS.md). Nothing is downloaded:
//
//   textures  soil, grass, leaf litter, sandstone paving and a macro-variation noise, drawn on
//             canvases at startup, seamless, sampled in world space (the ground has no UVs)
//   mask      one canvas over the map, 1 px = 1 m: R = grass, G = leaf litter, B = paving,
//             painted from scene.json (tree crowns, building footprints, roads), then blurred
//   shader    patched into the existing ground / lawn materials (after the G-buffer patch),
//             replacing their flat colour; pitches get mowing stripes
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** Draw on a seamless square canvas: `dot(x, y, fn)` repeats fn at the wrapped positions. */
function tile(size, draw, renderer, { srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const wrap = (x, y, r, fn) => {
    for (const ox of [0, -size, size]) for (const oy of [0, -size, size]) {
      if (x + ox < -r || x + ox > size + r || y + oy < -r || y + oy > size + r) continue;
      fn(x + ox, y + oy);
    }
  };
  draw(g, size, wrap);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}
const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

function soilTexture(renderer) {
  return tile(512, (g, S, wrap) => {
    const R = rng(3);
    g.fillStyle = hsl(32, 24, 50); g.fillRect(0, 0, S, S);
    // soft blotches of darker / paler dust
    for (let i = 0; i < 90; i++) {
      const x = R() * S, y = R() * S, r = 20 + R() * 60, dark = R() < 0.5;
      wrap(x, y, r, (px, py) => {
        const gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, dark ? hsl(28, 26, 40, 0.22) : hsl(38, 22, 60, 0.2)); gr.addColorStop(1, hsl(32, 24, 50, 0));
        g.fillStyle = gr; g.fillRect(px - r, py - r, 2 * r, 2 * r);
      });
    }
    // grit and pebbles
    for (let i = 0; i < 5200; i++) {
      const x = R() * S, y = R() * S, r = 0.6 + R() * (R() < 0.04 ? 3.2 : 1.3);
      const l = 34 + R() * 34;
      wrap(x, y, r, (px, py) => { g.fillStyle = hsl(28 + R() * 14, 10 + R() * 18, l, 0.8); g.beginPath(); g.arc(px, py, r, 0, 6.283); g.fill(); });
    }
  }, renderer);
}

function grassTexture(renderer) {
  return tile(512, (g, S, wrap) => {
    const R = rng(5);
    g.fillStyle = hsl(70, 26, 34); g.fillRect(0, 0, S, S);
    // dry and green blades, short strokes in every direction
    for (let i = 0; i < 16000; i++) {
      const x = R() * S, y = R() * S, len = 3 + R() * 7, a = R() * Math.PI * 2;
      const dry = R() < 0.35;
      const col = dry ? hsl(48 + R() * 10, 30 + R() * 15, 50 + R() * 14, 0.85) : hsl(78 + R() * 22, 28 + R() * 20, 26 + R() * 18, 0.85);
      wrap(x, y, len, (px, py) => {
        g.strokeStyle = col; g.lineWidth = 0.9 + R() * 0.8;
        g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); g.stroke();
      });
    }
  }, renderer);
}

function litterTexture(renderer) {
  return tile(512, (g, S, wrap) => {
    const R = rng(9);
    g.fillStyle = hsl(30, 26, 38); g.fillRect(0, 0, S, S);
    for (let i = 0; i < 2200; i++) {
      const x = R() * S, y = R() * S, w = 2 + R() * 5, h = 1 + R() * 2.2, a = R() * Math.PI;
      const col = R() < 0.6 ? hsl(28 + R() * 18, 30 + R() * 25, 26 + R() * 22, 0.9) : hsl(55 + R() * 20, 25 + R() * 20, 32 + R() * 18, 0.85);
      wrap(x, y, w, (px, py) => { g.save(); g.translate(px, py); g.rotate(a); g.fillStyle = col; g.beginPath(); g.ellipse(0, 0, w, h, 0, 0, 6.283); g.fill(); g.restore(); });
    }
    // twigs and kikar pods
    for (let i = 0; i < 260; i++) {
      const x = R() * S, y = R() * S, len = 8 + R() * 22, a = R() * Math.PI * 2;
      wrap(x, y, len, (px, py) => {
        g.strokeStyle = hsl(25, 25, 18 + R() * 12, 0.85); g.lineWidth = 1 + R() * 1.4;
        g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px + Math.cos(a + 0.4) * len * 0.5, py + Math.sin(a + 0.4) * len * 0.5, px + Math.cos(a) * len, py + Math.sin(a) * len); g.stroke();
      });
    }
  }, renderer);
}

function pavingTexture(renderer) {
  // red / pink Agra-Dholpur sandstone flags, 4 x 4 per tile, staggered rows
  return tile(512, (g, S) => {
    const R = rng(13);
    g.fillStyle = hsl(14, 18, 42); g.fillRect(0, 0, S, S);
    const n = 4, c = S / n;
    for (let row = 0; row < n; row++) for (let col = -1; col <= n; col++) {
      const off = row % 2 ? c / 2 : 0;
      const x = col * c + off, y = row * c;
      g.fillStyle = hsl(10 + R() * 14, 28 + R() * 14, 52 + R() * 12);
      g.fillRect(x + 3, y + 3, c - 6, c - 6);
      for (let k = 0; k < 120; k++) { g.fillStyle = hsl(15, 20, 40 + R() * 30, 0.25); g.fillRect(x + 3 + R() * (c - 6), y + 3 + R() * (c - 6), 2, 2); }
    }
  }, renderer);
}

function macroTexture(renderer) {
  return tile(256, (g, S, wrap) => {
    const R = rng(17);
    g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 160; i++) {
      const x = R() * S, y = R() * S, r = 10 + R() * 45, v = Math.floor(70 + R() * 116);
      wrap(x, y, r, (px, py) => {
        const gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, `rgba(${v},${v},${v},0.5)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
        g.fillStyle = gr; g.fillRect(px - r, py - r, 2 * r, 2 * r);
      });
    }
  }, renderer, { srgb: false });
}

// heights at scale 1 of scene.json tree kinds (vegetation.js OLD_TOP)
const TOP = [7.2, 9.4, 7.4, 1];

/** World mask over S.bounds, 1 px = 1 m: R grass, G leaf litter, B paving. */
function groundMask(S) {
  const [x0, y0, x1, y1] = S.bounds;
  const W = Math.ceil(x1 - x0), H = Math.ceil(y1 - y0);
  const X = (x) => x - x0, Y = (y) => y1 - y;
  const layer = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const path = (g, pts, close) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); if (close) g.closePath(); };
  const R = rng(21);

  // grass: patchy everywhere, lawns around buildings, none along the roads
  const grass = layer(), gg = grass.getContext('2d');
  gg.fillStyle = '#000'; gg.fillRect(0, 0, W, H);
  for (let i = 0; i < W * H / 900; i++) {
    const x = R() * W, y = R() * H, r = 6 + R() * 22;
    const gr = gg.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${0.25 + R() * 0.35})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    gg.fillStyle = gr; gg.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  gg.lineJoin = gg.lineCap = 'round';
  gg.strokeStyle = 'rgba(255,255,255,0.75)'; gg.lineWidth = 26;
  for (const b of S.buildings) { path(gg, b.pts, true); gg.stroke(); }
  gg.globalCompositeOperation = 'destination-out';
  gg.strokeStyle = 'rgba(0,0,0,0.9)';
  for (const r of S.roads) { gg.lineWidth = (r.w || 4) + 3; path(gg, r.pts); gg.stroke(); }
  gg.globalCompositeOperation = 'source-over';

  // leaf litter: under every tree crown, strongest at the trunk
  const litter = layer(), lg = litter.getContext('2d');
  lg.fillStyle = '#000'; lg.fillRect(0, 0, W, H);
  lg.globalCompositeOperation = 'lighter';
  for (const t of S.trees) {
    const h = t[2] * (TOP[t[3]] ?? 7), r = Math.max(2.5, h * 0.55);
    const x = X(t[0]), y = Y(t[1]);
    const gr = lg.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    lg.fillStyle = gr; lg.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  lg.globalCompositeOperation = 'source-over';

  // paving: a sandstone apron round each building
  const pave = layer(), pg = pave.getContext('2d');
  pg.fillStyle = '#000'; pg.fillRect(0, 0, W, H);
  pg.lineJoin = 'round'; pg.strokeStyle = '#fff'; pg.lineWidth = 4.2;
  for (const b of S.buildings) { path(pg, b.pts, true); pg.stroke(); }

  // soften, then pack the three layers into one RGB image
  const out = layer(), og = out.getContext('2d');
  const blurred = (src, px) => { const c = layer(), g = c.getContext('2d'); g.filter = `blur(${px}px)`; g.drawImage(src, 0, 0); return g.getImageData(0, 0, W, H).data; };
  const rG = blurred(grass, 3), gL = blurred(litter, 2), bP = blurred(pave, 0.6);
  const img = og.createImageData(W, H);
  for (let i = 0; i < img.data.length; i += 4) { img.data[i] = rG[i]; img.data[i + 1] = gL[i]; img.data[i + 2] = bP[i]; img.data[i + 3] = 255; }
  og.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out);
  t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return { texture: t, bounds: new THREE.Vector4(x0, y0, x1 - x0, y1 - y0) };
}

const GROUND_FRAG = /* glsl */`
	{
		vec2 wp = vGroundW.xz;
		// canvas row 0 = north edge; with flipY the texture's v runs south -> north (scene y = -z)
		vec2 mUv = vec2((wp.x - uGroundBounds.x) / uGroundBounds.z, ((-wp.y) - uGroundBounds.y) / uGroundBounds.w);
		bool inMap = all(greaterThanEqual(mUv, vec2(0.0))) && all(lessThanEqual(mUv, vec2(1.0)));
		// past the map (the land beyond the wall): woodland floor
		vec3 m = inMap ? texture2D(tGroundMask, mUv).rgb : vec3(0.2, 0.75, 0.0);
		float macro = texture2D(tGroundMacro, wp / 70.0).r;
		float macro2 = texture2D(tGroundMacro, wp / 17.0 + 0.37).r;
		vec3 soil = texture2D(tGroundSoil, wp / 6.0).rgb;
		vec3 grass = texture2D(tGroundGrass, wp / 4.0).rgb;
		vec3 litter = texture2D(tGroundLitter, wp / 5.0).rgb;
		vec3 pave = texture2D(tGroundPave, wp / 2.6).rgb;
		float gw, lw, pw;
		if (uGroundMode < 0.5) {
			gw = smoothstep(0.32, 0.72, m.r + (macro2 - 0.5) * 0.45);
			lw = smoothstep(0.18, 0.55, m.g + (macro - 0.5) * 0.3);
			pw = smoothstep(0.35, 0.6, m.b);
		} else {
			// lawns and pitches: mostly grass, worn patches
			gw = 1.0 - 0.45 * smoothstep(0.62, 0.8, macro2);
			lw = 0.0; pw = 0.0;
		}
		vec3 c = mix(soil, grass, gw);
		c = mix(c, litter, lw * (1.0 - pw));
		c = mix(c, pave, pw);
		if (uGroundMode > 1.5) c *= 0.92 + 0.08 * step(0.5, fract(wp.x / 9.0));   // mowing stripes
		c *= 0.86 + 0.28 * macro;
		diffuseColor.rgb = c;
	}
`;

/**
 * Re-texture campus.glb's ground plane and lawn polygons.
 * @param {object} o
 * @param {THREE.Object3D} o.mapScene   campus.glb scene (materials already G-buffer-patched)
 * @param {object} o.S                  scene.json (after the zone cut, the edge belt and kikar)
 * @param {THREE.WebGLRenderer} o.renderer
 */
export function createGround({ mapScene, S, renderer }) {
  const mask = groundMask(S);
  const uniforms = {
    tGroundMask: { value: mask.texture }, uGroundBounds: { value: mask.bounds },
    tGroundSoil: { value: soilTexture(renderer) }, tGroundGrass: { value: grassTexture(renderer) },
    tGroundLitter: { value: litterTexture(renderer) }, tGroundPave: { value: pavingTexture(renderer) },
    tGroundMacro: { value: macroTexture(renderer) },
  };
  const MODES = { ground: 0, area_park: 1, area_grass: 1, area_playground: 1, area_college: 1, area_pitch: 2 };
  let n = 0;
  mapScene.traverse((o) => {
    if (!o.isMesh || !(o.name in MODES)) return;
    const mode = MODES[o.name];
    const mat = o.material;
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev?.(sh, r);
      Object.assign(sh.uniforms, uniforms);
      sh.uniforms.uGroundMode = { value: mode };
      sh.vertexShader = 'varying vec3 vGroundW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvGroundW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = `varying vec3 vGroundW;
uniform sampler2D tGroundMask, tGroundSoil, tGroundGrass, tGroundLitter, tGroundPave, tGroundMacro;
uniform vec4 uGroundBounds;
uniform float uGroundMode;
` + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + GROUND_FRAG);
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|ground' + mode;
    mat.color.set(0xffffff);
    mat.roughness = 1;
    mat.needsUpdate = true;
    n++;
  });
  return { uniforms, meshes: n };
}
