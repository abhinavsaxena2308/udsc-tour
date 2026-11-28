// Road graph built from scene.json roads. Shared by traffic (drivable kinds) and, later,
// pedestrians (footways, paths, sidewalks).
//
// World axes as in main.js: x = east, z = south (scene.json y is north, so z = -y).
// Nodes sit wherever two selected ways share a vertex (or a way ends); each edge is the
// polyline between two nodes, with cumulative lengths for fast lookups.

export const DRIVABLE = new Set([
  'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
  'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service',
]);

const keyOf = (x, z) => `${Math.round(x * 2)},${Math.round(z * 2)}`;   // 0.5 m snapping

/**
 * @param {object[]} roads  scene.json roads
 * @param {Set<string>} kinds
 * @returns {{ nodes: {x:number,z:number,edges:number[]}[], edges: object[] }}
 */
export function buildRoadGraph(roads, kinds) {
  const ways = roads.filter((r) => kinds.has(r.kind)).map((r) => ({ ...r, pts: r.pts.map(([x, y]) => [x, -y]) }));
  // how many ways touch each vertex; way ends count twice so they always become nodes
  const use = new Map();
  for (const w of ways) w.pts.forEach(([x, z], i) => {
    const k = keyOf(x, z);
    use.set(k, (use.get(k) || 0) + (i === 0 || i === w.pts.length - 1 ? 2 : 1));
  });
  const nodes = [], nodeAt = new Map();
  const node = (x, z) => {
    const k = keyOf(x, z);
    if (!nodeAt.has(k)) { nodeAt.set(k, nodes.length); nodes.push({ x, z, edges: [] }); }
    return nodeAt.get(k);
  };
  const edges = [];
  for (const w of ways) {
    let start = 0;
    for (let i = 1; i < w.pts.length; i++) {
      if (i < w.pts.length - 1 && use.get(keyOf(...w.pts[i])) < 2) continue;
      const pts = w.pts.slice(start, i + 1);
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
      const len = cum[cum.length - 1];
      if (len > 0.5) {
        const e = {
          id: edges.length, a: node(...pts[0]), b: node(...pts[pts.length - 1]), pts, cum, len,
          w: w.w, kind: w.kind, name: w.name,
          // allowed travel: +1 = along pts, -1 = against; oneway -1 in OSM means reversed
          fwd: (w.oneway || 0) >= 0, back: (w.oneway || 0) <= 0,
        };
        edges.push(e);
        nodes[e.a].edges.push(e.id);
        nodes[e.b].edges.push(e.id);
      }
      start = i;
    }
  }
  return { nodes, edges };
}

/** Point and unit tangent at distance s along an edge, travelling in direction dir (+1 / -1). */
export function pointOnEdge(e, s, dir, out = { x: 0, z: 0, tx: 0, tz: 0 }) {
  const d = dir > 0 ? s : e.len - s;
  const t = Math.min(Math.max(d, 0), e.len);
  let k = 1;
  while (k < e.cum.length - 1 && e.cum[k] < t) k++;
  const [x0, z0] = e.pts[k - 1], [x1, z1] = e.pts[k];
  const seg = e.cum[k] - e.cum[k - 1] || 1;
  const f = (t - e.cum[k - 1]) / seg;
  out.x = x0 + (x1 - x0) * f;
  out.z = z0 + (z1 - z0) * f;
  out.tx = ((x1 - x0) / seg) * dir;
  out.tz = ((z1 - z0) / seg) * dir;
  return out;
}

/** Node a vehicle arrives at when it finishes edge e in direction dir. */
export const endNode = (e, dir) => (dir > 0 ? e.b : e.a);

/** Edges leaving `nodeIndex` that may be entered, as { edge, dir } (excluding `fromEdge`). */
export function exits(graph, nodeIndex, fromEdge) {
  const out = [];
  for (const id of graph.nodes[nodeIndex].edges) {
    if (id === fromEdge) continue;
    const e = graph.edges[id];
    if (e.a === nodeIndex && e.fwd) out.push({ edge: e, dir: 1 });
    if (e.b === nodeIndex && e.back) out.push({ edge: e, dir: -1 });
  }
  return out;
}

/** Nearest point on any edge to (x, z), within maxDist; returns { edge, s, dir, dist } or null. */
export function nearestOnGraph(graph, x, z, maxDist = 25) {
  let best = null;
  for (const e of graph.edges) {
    for (let k = 1; k < e.pts.length; k++) {
      const [x0, z0] = e.pts[k - 1], [x1, z1] = e.pts[k];
      const dx = x1 - x0, dz = z1 - z0, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / l2));
      const d = Math.hypot(x - x0 - dx * t, z - z0 - dz * t);
      if (d < maxDist && (!best || d < best.dist)) best = { edge: e, s: e.cum[k - 1] + t * Math.sqrt(l2), dist: d, tx: dx, tz: dz };
    }
  }
  return best;
}
