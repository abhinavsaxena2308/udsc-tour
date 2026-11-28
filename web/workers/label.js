// Rasterise the label SDF atlas off the main thread (OffscreenCanvas) and hand the
// pixels back as a transferable buffer.
import { rasterizeAtlas } from '../ui/sdf.js';

self.onmessage = (e) => {
  const { chars, font } = e.data;
  const res = rasterizeAtlas(chars, font, (w, h) => new OffscreenCanvas(w, h));
  self.postMessage(res, [res.data.buffer]);
};
