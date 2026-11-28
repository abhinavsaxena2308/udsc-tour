// Single-channel SDF glyph atlas (Felzenszwalb & Huttenlocher distance transform).
// DOM-free: runs in web/workers/label.js with an OffscreenCanvas, or on the main thread.
export const CELL = 64, FONT_PX = 44, SDF_RADIUS = 8;

function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
}
function edt2d(grid, w, h) {
  const f = new Float64Array(Math.max(w, h)), d = new Float64Array(f.length), v = new Int32Array(f.length), z = new Float64Array(f.length + 1);
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = grid[y * w + x]; edt1d(f, h, d, v, z); for (let y = 0; y < h; y++) grid[y * w + x] = d[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = grid[y * w + x]; edt1d(f, w, d, v, z); for (let x = 0; x < w; x++) grid[y * w + x] = Math.sqrt(d[x]); }
}

/** @returns {{ data: Uint8Array, W: number, H: number, glyphs: Record<string, object> }} */
export function rasterizeAtlas(chars, font, makeCanvas) {
  const cols = 12, rows = Math.ceil(chars.length / cols);
  const W = cols * CELL, H = rows * CELL;
  const data = new Uint8Array(W * H * 4);
  const c = makeCanvas(CELL, CELL);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = `600 ${FONT_PX}px ${font}`;
  g.textBaseline = 'alphabetic';
  const ascent = FONT_PX * 0.78;
  const glyphs = {};
  const outer = new Float64Array(CELL * CELL), inner = new Float64Array(CELL * CELL);
  chars.forEach((ch, i) => {
    const adv = g.measureText(ch).width;
    g.clearRect(0, 0, CELL, CELL);
    g.fillStyle = '#fff';
    const ox = Math.round((CELL - adv) / 2);
    g.fillText(ch, ox, Math.round((CELL - FONT_PX) / 2 + ascent));
    const a = g.getImageData(0, 0, CELL, CELL).data;
    for (let p = 0; p < CELL * CELL; p++) {
      const cov = a[p * 4 + 3] / 255;
      outer[p] = cov >= 0.5 ? 0 : 1e20;
      inner[p] = cov >= 0.5 ? 1e20 : 0;
    }
    edt2d(outer, CELL, CELL); edt2d(inner, CELL, CELL);
    const cx = (i % cols) * CELL, cy = Math.floor(i / cols) * CELL;
    for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
      const p = y * CELL + x;
      const dist = outer[p] - inner[p];                      // >0 outside, <0 inside
      const v = Math.max(0, Math.min(255, Math.round(255 * (0.5 - dist / (2 * SDF_RADIUS)))));
      const o = ((cy + y) * W + cx + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
    }
    glyphs[ch] = { adv, ox, u0: cx / W, v0: cy / H, u1: (cx + CELL) / W, v1: (cy + CELL) / H };
  });
  return { data, W, H, glyphs };
}
