// Edge of the tour area (scene.json `zone`, written by tools/zone.mjs): a campus boundary wall
// just outside the walk limit and a belt of trees behind it, so the empty land past the cut
// never shows. Both are generated from the zone polygon at startup; nothing is downloaded.
//
//   wall    brick-red plaster like the campus parapets (build_map.py parapet_campus), cream
//           coping, a pier every ~3.6 m and at every corner; one mesh, one draw call
//   trees   rows 4-26 m outside the zone, jittered, mixed kinds; appended to scene.json trees
//           so the vegetation BatchedMesh (and its far billboards) draws them
import * as THREE from 'three';

const H = 2.3;            // wall height
const T = 0.32;           // wall thickness
const OUT = 0.7;          // wall centre line, outside the walk limit (the player's radius is 0.42)
const PIER = 0.52, PIER_EVERY = 3.6, PIER_H = H + 0.22;
const BRICK = new THREE.Color().setRGB(0.56, 0.20, 0.14, THREE.LinearSRGBColorSpace);
const PIER_C = new THREE.Color().setRGB(0.50, 0.18, 0.13, THREE.LinearSRGBColorSpace);
const COPING = new THREE.Color().setRGB(0.80, 0.77, 0.70, THREE.LinearSRGBColorSpace);

const signedArea = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
function pip(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function distToPoly(x, y, poly) {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return d;
}
/** Outward unit normal of each edge i -> i+1 (scene x / y, y north). */
function normals(poly) {
  const o = Math.sign(signedArea(poly)) || 1;
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return o > 0 ? [dy / l, -dx / l] : [-dy / l, dx / l];
  });
}

/**
 * Tree positions in a belt outside the zone, as scene.json trees [x, y, scale, kind].
 * @param {number[][]} zone  polygon in scene metres
 * @param {() => number} rand
 */
export function edgeTrees(zone, rand, { near = 4, far = 26, spacing = 6.5 } = {}) {
  const N = normals(zone);
  const out = [], taken = new Set();
  for (let i = 0; i < zone.length; i++) {
    const a = zone[i], b = zone[(i + 1) % zone.length], n = N[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    for (let d = near, row = 0; d <= far; d += spacing * 0.8, row++) {
      for (let s = (row % 2) * spacing * 0.5; s < len; s += spacing) {
        const j = spacing * 0.35;
        const x = a[0] + ux * s + n[0] * d + (rand() - 0.5) * j;
        const y = a[1] + uy * s + n[1] * d + (rand() - 0.5) * j;
        const key = Math.round(x / 4) + ',' + Math.round(y / 4);
        if (taken.has(key) || pip(x, y, zone) || distToPoly(x, y, zone) < near - 1) continue;
        taken.add(key);
        // nearer rows a little shorter so the wall still reads in front of them
        const sc = (0.85 + rand() * 0.5) * (row === 0 ? 0.9 : 1);
        out.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(sc * 100) / 100, [0, 0, 1, 2][Math.floor(rand() * 4)]]);
      }
    }
  }
  return out;
}

/**
 * The boundary wall as one mesh.
 * @param {number[][]} zone  polygon in scene metres
 * @param {{ patch?: (m: THREE.Material) => void }} [o]
 */
export function createBoundaryWall(zone, o = {}) {
  const N = normals(zone);
  // wall line: the zone offset outward by OUT, mitred at the corners (capped on sharp ones)
  const line = zone.map((p, i) => {
    const n0 = N[(i + zone.length - 1) % zone.length], n1 = N[i];
    let mx = n0[0] + n1[0], my = n0[1] + n1[1];
    const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
    const k = OUT / Math.max(0.35, mx * n1[0] + my * n1[1]);
    return [p[0] + mx * k, p[1] + my * k];
  });
  const pos = [], nor = [], col = [];
  const quad = (a, b, c, d, n, color) => {
    for (const v of [a, b, c, a, c, d]) { pos.push(v[0], v[1], v[2]); nor.push(n[0], n[1], n[2]); col.push(color.r, color.g, color.b); }
  };
  /** Box along p -> q (scene x / y), width w, from y0 to y1; no bottom face. */
  const prism = (p, q, w, y0, y1, color, capColor = color) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l * w / 2, ny = dx / l * w / 2;
    // to world: x = sx, z = -sy
    const P = (x, y, h) => [x, h, -y];
    const a0 = P(p[0] + nx, p[1] + ny, y0), b0 = P(q[0] + nx, q[1] + ny, y0), c0 = P(q[0] - nx, q[1] - ny, y0), d0 = P(p[0] - nx, p[1] - ny, y0);
    const a1 = P(p[0] + nx, p[1] + ny, y1), b1 = P(q[0] + nx, q[1] + ny, y1), c1 = P(q[0] - nx, q[1] - ny, y1), d1 = P(p[0] - nx, p[1] - ny, y1);
    const side = (s) => [s * -dy / l, 0, s * -dx / l];
    quad(a0, b0, b1, a1, side(1), color);           // left face (+normal side)
    quad(c0, d0, d1, c1, side(-1), color);          // right face
    quad(b0, c0, c1, b1, [dx / l, 0, -dy / l], color);   // end q
    quad(d0, a0, a1, d1, [-dx / l, 0, dy / l], color);   // end p
    quad(a1, b1, c1, d1, [0, 1, 0], capColor);      // top
  };
  for (let i = 0; i < line.length; i++) {
    const p = line[i], q = line[(i + 1) % line.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 0.05) continue;
    prism(p, q, T, 0, H - 0.08, BRICK, COPING);
    prism(p, q, T + 0.12, H - 0.08, H, COPING);     // coping, a little wider than the wall
    // piers: at the corner, then evenly along the run
    const nP = Math.max(1, Math.round(len / PIER_EVERY));
    for (let k = 0; k < nP; k++) {
      const t = k / nP, c = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const ux = (q[0] - p[0]) / len * PIER / 2, uy = (q[1] - p[1]) / len * PIER / 2;
      prism([c[0] - ux, c[1] - uy], [c[0] + ux, c[1] + uy], PIER, 0, PIER_H - 0.1, PIER_C, COPING);
      prism([c[0] - ux * 1.25, c[1] - uy * 1.25], [c[0] + ux * 1.25, c[1] + uy * 1.25], PIER * 1.25, PIER_H - 0.1, PIER_H, COPING);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  // double-sided: the wall is seen from inside the campus and, over its top, from behind
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  o.patch?.(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'zone_wall';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
