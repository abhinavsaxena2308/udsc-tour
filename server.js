// No-build static server for the tour.  node server.js  ->  http://localhost:5180
// (The Vite path is `npm run dev` / `npm run build` + `npm run preview`.)
//
// index.html has no importmap (Vite resolves bare imports itself), so this server
// injects one on the fly that points `three` at node_modules. Text-like responses
// are gzipped when the browser accepts it.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = process.env.PORT || 5180;
const WEB = path.join(__dirname, 'web');
const MODS = path.join(__dirname, 'node_modules');
const PUBLIC = path.join(WEB, 'public');   // like Vite's publicDir: served at the site root
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.ktx2': 'image/ktx2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.json', '.css', '.svg', '.wasm']);
const IMPORTMAP = `<script type="importmap">
{ "imports": {
  "three": "/node_modules/three/build/three.module.js",
  "three/addons/": "/node_modules/three/examples/jsm/",
  "postprocessing": "/node_modules/postprocessing/build/index.js",
  "meshoptimizer/simplifier": "/node_modules/meshoptimizer/meshopt_simplifier.js"
} }
</script>`;
const gzCache = new Map();   // file -> { mtime, buf }

function resolve(url) {
  if (url.startsWith('/node_modules/')) return [MODS, url.slice('/node_modules/'.length)];
  const rel = url.slice(1);
  if (rel && fs.existsSync(path.join(PUBLIC, rel))) return [PUBLIC, rel];
  return [WEB, rel];
}

function send(req, res, file, buf) {
  const ext = path.extname(file);
  const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
  if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    const mtime = fs.statSync(file).mtimeMs;
    let hit = gzCache.get(file);
    if (!hit || hit.mtime !== mtime || ext === '.html') {
      hit = { mtime, buf: zlib.gzipSync(buf, { level: 9 }) };
      gzCache.set(file, hit);
    }
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
    buf = hit.buf;
  }
  res.writeHead(200, headers);
  res.end(buf);
}

http.createServer((req, res) => {
  // dev-only: save a debug capture (PNG data URL in the body) into docs/
  if (req.method === 'POST' && req.url.startsWith('/__save?name=')) {
    const name = decodeURIComponent(req.url.split('=')[1]).replace(/[^\w.-]/g, '_');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const out = path.join(__dirname, 'docs', name);
      if (!out.startsWith(path.join(__dirname, 'docs') + path.sep)) { res.writeHead(403); return res.end('bad name'); }
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, Buffer.from(body.split(',')[1], 'base64'));
      res.writeHead(200); res.end(out);
    });
    return;
  }
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  const [base, rel] = resolve(url);
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    if (file === path.join(WEB, 'index.html')) {
      buf = Buffer.from(buf.toString('utf8').replace('</head>', IMPORTMAP + '\n</head>'));
    }
    send(req, res, file, buf);
  });
}).listen(PORT, () => console.log(`South Campus tour (no-build): http://localhost:${PORT}`));
