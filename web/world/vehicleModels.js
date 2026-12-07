// Vehicle models for traffic.js, generated: generic Indian hatchback, sedan and SUV, the green
// and yellow CNG auto-rickshaw, and parked scooters and motorbikes. No brand is copied; the
// shapes are the common proportions of each type.
//
// Bodies are side profiles (length z forward, height y) extruded across the width, so bonnets
// slope, windscreens rake and roofs curve; the glasshouse is a narrower dark extrusion with
// paint pillars at its edges. Layout matches traffic.js: non-indexed, position / normal /
// COLOR_0 (rgb, a = 1 plain / 0.75 paint, tinted per vehicle / 0.5 light, glows at dusk),
// ground at y = 0, forward +z.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PLAIN = 1, PAINT = 0.75, LIGHT = 0.5;

function colourise(g, color, code) {
  g.deleteAttribute('uv');
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b, code], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(a, 4));
  return g;
}
/** Box part (centre x, y, z). */
export function part(w, h, d, color, x, y, z, code = PLAIN, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return colourise(g, color, code);
}
/** Side profile [[z, y], ...] extruded `width` across x, centred on x0. */
function profile(pts, width, color, code = PLAIN, x0 = 0) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  let g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 6 });
  g = g.index ? g.toNonIndexed() : g;
  g.rotateY(-Math.PI / 2);           // shape x -> world z, extrusion -> world -x
  g.translate(x0 + width / 2, 0, 0);
  g.computeVertexNormals();
  return colourise(g, color, code);
}
/** A cylinder along x (wheels, lamps). */
function cylX(r, w, color, x, y, z, code = PLAIN, seg = 12) {
  const g = new THREE.CylinderGeometry(r, r, w, seg).toNonIndexed();
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return colourise(g, color, code);
}
const merge = (parts) => mergeGeometries(parts);

const GLASS = 0x18222b, TRIM = 0x1c1d20, CHROME = 0xb9bcc0, HEAD = 0xfff3c8, TAIL = 0xd01818, PLATE = 0xf3f3ee;

/**
 * A car from its numbers: length, width, sill and belt heights, roof line, glasshouse profile.
 * @returns {THREE.BufferGeometry}
 */
function car({ L, W, body, glass, roof, pillars, wheelZ, wheelR }) {
  const parts = [
    profile(body, W, 0xffffff, PAINT),
    profile(glass, W - 0.1, GLASS),
    profile(roof, W - 0.06, 0xffffff, PAINT),
  ];
  for (const pil of pillars) for (const s of [-1, 1]) parts.push(profile(pil, 0.05, 0xffffff, PAINT, s * (W / 2 - 0.07)));
  const zf = L / 2, zr = -L / 2;
  // bumpers, grille, lamps, plates, mirrors, arches, sills
  parts.push(
    part(W + 0.02, 0.2, 0.18, TRIM, 0, 0.42, zf - 0.02),
    part(W + 0.02, 0.2, 0.18, TRIM, 0, 0.44, zr + 0.02),
    part(W * 0.42, 0.14, 0.04, TRIM, 0, 0.68, zf + 0.04),
    part(0.34, 0.13, 0.05, HEAD, -W / 2 + 0.28, 0.76, zf + 0.02, LIGHT),
    part(0.34, 0.13, 0.05, HEAD, W / 2 - 0.28, 0.76, zf + 0.02, LIGHT),
    part(0.3, 0.14, 0.05, TAIL, -W / 2 + 0.24, 0.84, zr - 0.02, LIGHT),
    part(0.3, 0.14, 0.05, TAIL, W / 2 - 0.24, 0.84, zr - 0.02, LIGHT),
    part(0.52, 0.12, 0.02, PLATE, 0, 0.48, zf + 0.12),
    part(0.52, 0.12, 0.02, PLATE, 0, 0.62, zr - 0.06),
    part(0.08, 0.1, 0.16, 0xffffff, -W / 2 - 0.05, 1.0 + (glass[0][1] - 0.9) * 0.5, glass[0][0] - 0.25, PAINT),
    part(0.08, 0.1, 0.16, 0xffffff, W / 2 + 0.05, 1.0 + (glass[0][1] - 0.9) * 0.5, glass[0][0] - 0.25, PAINT),
    part(W + 0.03, 0.1, L - 1.6, TRIM, 0, 0.36, 0),
  );
  for (const z of wheelZ) parts.push(part(W + 0.04, wheelR * 1.15, wheelR * 2.5, 0x111214, 0, wheelR * 0.95, z));   // arch shadows
  return merge(parts);
}

const MODELS = {
  hatch: {
    geometry: () => car({
      L: 3.8, W: 1.66,
      body: [[-1.9, 0.32], [1.9, 0.32], [1.95, 0.55], [1.88, 0.78], [1.25, 0.9], [-1.72, 0.98], [-1.92, 0.88]],
      glass: [[1.18, 0.89], [0.38, 1.4], [-1.3, 1.44], [-1.74, 0.97]],
      roof: [[0.42, 1.39], [-1.32, 1.43], [-1.34, 1.5], [0.32, 1.47]],
      pillars: [[[1.18, 0.9], [1.08, 0.9], [0.3, 1.41], [0.42, 1.41]], [[-0.12, 0.95], [-0.26, 0.95], [-0.26, 1.44], [-0.12, 1.44]], [[-1.3, 1.44], [-1.46, 1.44], [-1.9, 0.96], [-1.74, 0.96]]],
      wheelZ: [1.2, -1.2], wheelR: 0.3,
    }),
    wheels: [[-0.78, 0.3, 1.2], [0.78, 0.3, 1.2], [-0.78, 0.3, -1.2], [0.78, 0.3, -1.2]], wheelScale: 1,
  },
  sedan: {
    geometry: () => car({
      L: 4.4, W: 1.72,
      body: [[-2.2, 0.34], [2.2, 0.34], [2.24, 0.56], [2.15, 0.78], [1.35, 0.9], [-1.45, 0.93], [-2.18, 0.98], [-2.24, 0.78]],
      glass: [[1.3, 0.88], [0.45, 1.4], [-0.9, 1.43], [-1.5, 0.94]],
      roof: [[0.5, 1.39], [-0.92, 1.42], [-0.95, 1.49], [0.4, 1.47]],
      pillars: [[[1.3, 0.89], [1.18, 0.89], [0.38, 1.41], [0.5, 1.41]], [[-0.18, 0.95], [-0.32, 0.95], [-0.32, 1.43], [-0.18, 1.43]], [[-0.9, 1.43], [-1.06, 1.43], [-1.62, 0.94], [-1.48, 0.94]]],
      wheelZ: [1.35, -1.38], wheelR: 0.31,
    }),
    wheels: [[-0.8, 0.31, 1.35], [0.8, 0.31, 1.35], [-0.8, 0.31, -1.38], [0.8, 0.31, -1.38]], wheelScale: 1.03,
  },
  suv: {
    geometry: () => car({
      L: 4.45, W: 1.82,
      body: [[-2.22, 0.42], [2.22, 0.42], [2.27, 0.72], [2.18, 1.0], [1.5, 1.1], [-2.12, 1.13], [-2.26, 1.0]],
      glass: [[1.45, 1.08], [0.8, 1.62], [-1.95, 1.66], [-2.12, 1.12]],
      roof: [[0.84, 1.61], [-1.96, 1.65], [-1.98, 1.74], [0.74, 1.7]],
      pillars: [[[1.45, 1.09], [1.33, 1.09], [0.7, 1.63], [0.82, 1.63]], [[-0.36, 1.12], [-0.5, 1.12], [-0.5, 1.65], [-0.36, 1.65]], [[-1.92, 1.66], [-2.08, 1.66], [-2.2, 1.12], [-2.06, 1.12]]],
      wheelZ: [1.42, -1.42], wheelR: 0.36,
    }),
    wheels: [[-0.84, 0.36, 1.42], [0.84, 0.36, 1.42], [-0.84, 0.36, -1.42], [0.84, 0.36, -1.42]], wheelScale: 1.2,
  },
};

/** The CNG auto-rickshaw: green tub, yellow hood, one front wheel. */
function autoGeometry() {
  const GREEN = 0x1d8a3e, YELLOW = 0xf2c21a, BLACK = 0x161718;
  return merge([
    // tub and front cowl in one side profile
    profile([[-1.25, 0.34], [0.5, 0.34], [0.85, 0.42], [1.2, 0.5], [1.3, 0.62], [1.32, 1.0], [1.08, 1.04], [0.62, 0.8], [-1.25, 0.8]], 1.32, GREEN),
    part(1.34, 0.06, 2.2, BLACK, 0, 0.82, -0.12),                         // rubber strip at the tub's lip
    // hood: a curved yellow canopy over the cabin, open sides
    profile([[0.98, 1.34], [1.18, 1.58], [0.72, 1.76], [-0.95, 1.8], [-1.3, 1.66], [-1.3, 1.56], [-0.98, 1.71], [0.7, 1.67], [1.06, 1.52], [0.9, 1.34]], 1.32, YELLOW),
    part(1.3, 0.85, 0.06, YELLOW, 0, 1.2, -1.27),                         // rear panel
    part(1.22, 0.42, 0.04, BLACK, 0, 1.42, -1.3),                         // rear canvas window
    part(0.05, 0.62, 0.05, BLACK, -0.62, 1.08, 0.95), part(0.05, 0.62, 0.05, BLACK, 0.62, 1.08, 0.95),   // windscreen posts
    part(1.2, 0.5, 0.03, GLASS, 0, 1.18, 1.0, PLAIN, -0.32),              // raked windscreen
    part(0.05, 0.85, 0.05, BLACK, -0.64, 1.2, -1.22), part(0.05, 0.85, 0.05, BLACK, 0.64, 1.2, -1.22),
    // canvas side curtains rolled up under the hood
    part(0.06, 0.12, 2.0, BLACK, -0.64, 1.62, -0.15), part(0.06, 0.12, 2.0, BLACK, 0.64, 1.62, -0.15),
    // seats, handlebar, headlamp, tail lamps, number plate
    part(1.1, 0.16, 0.55, 0x3a2a22, 0, 0.92, -0.75), part(1.1, 0.5, 0.12, 0x3a2a22, 0, 1.15, -1.02),
    part(0.42, 0.12, 0.45, 0x3a2a22, 0, 0.9, 0.35),
    part(0.62, 0.03, 0.03, CHROME, 0, 1.12, 0.78), part(0.04, 0.24, 0.04, CHROME, 0, 1.0, 0.82),
    colourise(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 10).toNonIndexed().rotateX(Math.PI / 2).translate(0, 0.98, 1.33), HEAD, LIGHT),
    part(0.1, 0.07, 0.03, TAIL, -0.5, 0.7, -1.27, LIGHT), part(0.1, 0.07, 0.03, TAIL, 0.5, 0.7, -1.27, LIGHT),
    part(0.38, 0.12, 0.02, 0xf3d21a, 0, 0.55, -1.27),
    part(0.32, 0.12, 0.6, BLACK, 0, 0.55, 1.32),                          // front mudguard
  ]);
}
const AUTO_WHEELS = [[0, 0.28, 1.35], [-0.62, 0.28, -0.8], [0.62, 0.28, -0.8]];

/** Tyre with a lighter hub; radius 0.3, along x. */
function wheelGeometry() {
  return merge([
    cylX(0.3, 0.18, 0x111214, 0, 0, 0, PLAIN, 14),
    cylX(0.17, 0.19, 0x9a9da2, 0, 0, 0, PLAIN, 10),
  ]);
}

function scooterGeometry() {
  return merge([
    profile([[-0.85, 0.28], [0.62, 0.28], [0.72, 0.42], [0.62, 1.0], [0.52, 1.04], [0.42, 0.52], [-0.28, 0.5], [-0.86, 0.72]], 0.6, 0xffffff, PAINT),
    part(0.32, 0.1, 0.62, 0x1b1b1d, 0, 0.82, -0.42),                        // seat
    part(0.62, 0.04, 0.04, 0x1b1b1d, 0, 1.06, 0.55),                        // handlebar
    part(0.16, 0.1, 0.05, HEAD, 0, 0.95, 0.68, LIGHT),
    cylX(0.24, 0.1, 0x111214, 0, 0.24, 0.62, PLAIN, 12), cylX(0.24, 0.1, 0x111214, 0, 0.24, -0.62, PLAIN, 12),
  ]);
}

function bikeGeometry() {
  return merge([
    profile([[-0.15, 0.62], [0.42, 0.62], [0.52, 0.9], [0.3, 0.98], [-0.05, 0.92]], 0.34, 0xffffff, PAINT),   // tank
    part(0.26, 0.1, 0.66, 0x1b1b1d, 0, 0.86, -0.42),                       // seat
    part(0.26, 0.3, 0.42, 0x4a4c50, 0, 0.45, 0.05),                        // engine
    part(0.08, 0.08, 0.7, 0xb9bcc0, 0.16, 0.36, -0.45),                    // silencer
    part(0.7, 0.04, 0.04, 0x1b1b1d, 0, 1.06, 0.6),                         // handlebar
    part(0.05, 0.6, 0.05, 0x8a8d92, 0, 0.72, 0.74, PLAIN, 0.35),           // fork
    part(0.18, 0.14, 0.1, HEAD, 0, 0.98, 0.78, LIGHT),
    cylX(0.32, 0.1, 0x111214, 0, 0.32, 0.8, PLAIN, 14), cylX(0.32, 0.12, 0x111214, 0, 0.32, -0.72, PLAIN, 14),
  ]);
}

export const TWO_WHEELER_COLORS = [0xb3201f, 0x16171a, 0xf2f2f0, 0x23468c, 0x6b6e73, 0x7a2430, 0xc9c2b0, 0x2d6e4e];

/** Geometries by name, and the wheel layout of each wheeled model. */
export function vehicleGeometries() {
  return {
    geoms: {
      auto: autoGeometry(), wheel: wheelGeometry(), scooter: scooterGeometry(), bike: bikeGeometry(),
      ...Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, m.geometry()])),
    },
    wheels: { auto: { at: AUTO_WHEELS, scale: 0.94 }, ...Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { at: m.wheels, scale: m.wheelScale }])) },
    carModels: Object.keys(MODELS),
  };
}
