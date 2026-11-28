"""Build the South Campus 3D map inside Blender from web/assets/scene.json.

Run:  blender -b -P tools/build_map.py
Outputs: model/south_campus.blend, model/preview.png,
         web/assets/campus.glb (map), web/assets/veg.glb (tree/bush prototypes)
"""
import bpy, bmesh, json, math, os, random, sys
import numpy as np
from mathutils import Vector, Matrix

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCENE = os.path.join(ROOT, "web", "assets", "scene.json")
TEX = os.path.join(ROOT, "web", "assets", "tex")
MODEL = os.path.join(ROOT, "model")
os.makedirs(TEX, exist_ok=True)
os.makedirs(MODEL, exist_ok=True)
S = json.load(open(SCENE, encoding="utf-8"))
random.seed(11)
FLOOR = 3.3

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def collection(name):
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    return c


COL_MAP = collection("Map")
COL_VEG = collection("Vegetation")
COL_PROTO = collection("Prototypes")


# ------------------------------------------------------------------ textures
def save_image(name, arr):
    """arr: HxWx3 float 0..1, row 0 = top"""
    h, w, _ = arr.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(arr, 0, 1)
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.pixels.foreach_set(rgba[::-1].ravel())
    img.filepath_raw = os.path.join(TEX, name + ".png")
    img.file_format = "PNG"
    img.save()
    return bpy.data.images.load(img.filepath_raw)


def facade(name, wall, trim, brick=False, glass=False, seed=0):
    n = 256
    rng = np.random.default_rng(seed)
    a = np.empty((n, n, 3), dtype=np.float32)
    a[:] = wall
    if brick:
        bh, bw = 8, 22
        for row in range(n // bh):
            off = (bw // 2) if row % 2 else 0
            y0 = row * bh
            for col in range(-1, n // bw + 2):
                x0 = col * bw + off
                xa, xb = max(0, x0), min(n, x0 + bw - 1)
                if xb <= xa:
                    continue
                tint = 1 + rng.uniform(-0.13, 0.10)
                a[y0:y0 + bh - 1, xa:xb] = np.array(wall) * tint
            a[y0 + bh - 1:y0 + bh, :] = np.array(wall) * 0.62 + 0.12
        # mortar verticals already implied by the 1px gaps
    else:
        a *= (1 + rng.normal(0, 0.018, (n, n, 1))).astype(np.float32)
        # faint rain streaks
        streak = rng.uniform(0.94, 1.0, (1, n, 1)).astype(np.float32)
        a *= streak
    # floor band (slab line) at the bottom of every storey
    a[n - 16:n, :] = trim
    a[n - 17:n - 16, :] = np.array(trim) * 0.7
    if glass:
        g = np.linspace(0.75, 1.15, n, dtype=np.float32)[:, None, None]
        a[10:n - 20, 6:n - 6] = np.array([0.30, 0.46, 0.58]) * g[10:n - 20]
        a[10:n - 20, n // 2 - 2:n // 2 + 2] = np.array(trim) * 0.8
        a[n // 2 - 2:n // 2 + 2, 6:n - 6] = np.array(trim) * 0.8
    else:
        x0, x1, y0, y1 = 62, 194, 56, 172          # window opening
        a[y0 - 6:y1 + 6, x0 - 6:x1 + 6] = trim      # frame
        a[y0 - 14:y0 - 6, x0 - 16:x1 + 16] = np.array(trim) * 0.72  # chajja
        g = np.linspace(1.2, 0.7, y1 - y0, dtype=np.float32)[:, None, None]
        a[y0:y1, x0:x1] = np.array([0.16, 0.24, 0.31]) * g
        a[y0:y1, (x0 + x1) // 2 - 2:(x0 + x1) // 2 + 2] = trim
        a[(y0 + y1) // 2 - 2:(y0 + y1) // 2 + 2, x0:x1] = trim
        a[y1 + 6:y1 + 12, x0 - 10:x1 + 10] = np.array(trim) * 0.85  # sill
    return save_image(name, a)


def asphalt(name, base, seed):
    n = 256
    rng = np.random.default_rng(seed)
    a = np.empty((n, n, 3), dtype=np.float32)
    a[:] = base
    a *= (1 + rng.normal(0, 0.07, (n, n, 1))).astype(np.float32)          # fine grain
    blot = rng.normal(0, 1, (16, 16)).astype(np.float32)                   # large worn patches
    blot = np.kron(blot, np.ones((16, 16), dtype=np.float32))
    a *= (1 + 0.05 * blot)[..., None]
    grit = rng.random((n, n)) > 0.985                                       # pale stone chips
    a[grit] = np.array(base) * 1.9
    return save_image(name, a)


def paving(name, base, seed):
    n = 256
    rng = np.random.default_rng(seed)
    a = np.empty((n, n, 3), dtype=np.float32)
    t = 32
    for r in range(n // t):
        for c in range(n // t):
            a[r * t:(r + 1) * t, c * t:(c + 1) * t] = np.array(base) * (1 + rng.uniform(-0.07, 0.07))
    a[::t, :] = np.array(base) * 0.72
    a[:, ::t] = np.array(base) * 0.72
    a *= (1 + rng.normal(0, 0.02, (n, n, 1))).astype(np.float32)
    return save_image(name, a)


def mat(name, color, rough=0.9, image=None, metallic=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs[0], out.inputs[0])
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metallic
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    m.diffuse_color = (*color, 1)
    return m


STYLES = {
    #        wall colour          trim colour           brick  glass
    "brick": ((0.62, 0.22, 0.15), (0.86, 0.79, 0.66), True, False),
    "cream": ((0.87, 0.81, 0.68), (0.96, 0.94, 0.88), False, False),
    "yellow": ((0.89, 0.78, 0.50), (0.97, 0.95, 0.90), False, False),
    "pink": ((0.84, 0.66, 0.60), (0.95, 0.92, 0.88), False, False),
    "white": ((0.90, 0.90, 0.87), (0.72, 0.72, 0.70), False, False),
    "grey": ((0.66, 0.66, 0.64), (0.85, 0.85, 0.83), False, False),
    "glass": ((0.55, 0.60, 0.64), (0.80, 0.82, 0.84), False, True),
}
WALL_MAT = {}
for i, (k, (wall, trim, brick, glass)) in enumerate(STYLES.items()):
    img = facade("facade_" + k, wall, trim, brick, glass, seed=i)
    WALL_MAT[k] = mat("wall_" + k, wall, 0.85 if not glass else 0.35, img)
WALL_MAT["shed"] = mat("wall_shed", (0.62, 0.70, 0.66), 0.6)
M_ROOF = mat("roof", (0.60, 0.59, 0.57), 0.95)
M_ROOF_BRICK = mat("roof_campus", (0.55, 0.47, 0.42), 0.95)
M_PARAPET = mat("parapet", (0.80, 0.77, 0.70), 0.9)
M_PARAPET_BRICK = mat("parapet_campus", (0.56, 0.20, 0.14), 0.9)
M_TANK = mat("water_tank", (0.05, 0.05, 0.06), 0.5)
M_GROUND = mat("ground", (0.50, 0.47, 0.36), 1.0)
M_ROAD = mat("road", (0.17, 0.17, 0.185), 0.92, asphalt("asphalt_dark", (0.17, 0.17, 0.185), 1))
M_ROAD_MINOR = mat("road_minor", (0.24, 0.24, 0.25), 0.95, asphalt("asphalt_light", (0.24, 0.24, 0.25), 2))
M_PATH = mat("footpath", (0.66, 0.60, 0.50), 1.0, paving("paving_path", (0.66, 0.60, 0.50), 3))
M_SIDEWALK = mat("sidewalk", (0.62, 0.61, 0.58), 1.0, paving("paving_sidewalk", (0.62, 0.61, 0.58), 4))
M_KERB = mat("kerb", (0.80, 0.78, 0.30), 0.9)
M_MARK = mat("road_marking", (0.92, 0.92, 0.88), 0.8)
AREA_MAT = {
    "college": mat("campus_ground", (0.50, 0.55, 0.36), 1.0),
    "park": mat("park", (0.24, 0.46, 0.20), 1.0),
    "grass": mat("grass", (0.34, 0.56, 0.25), 1.0),
    "pitch": mat("pitch", (0.38, 0.62, 0.30), 1.0),
    "playground": mat("playground", (0.74, 0.62, 0.42), 1.0),
    "parking": mat("parking", (0.40, 0.40, 0.42), 1.0),
    "plaza": mat("plaza", (0.72, 0.68, 0.60), 1.0),
    "water": mat("water", (0.16, 0.38, 0.50), 0.15),
}
AREA_Z = {"college": 0.03, "park": 0.06, "grass": 0.09, "playground": 0.12, "parking": 0.12,
          "plaza": 0.12, "pitch": 0.15, "water": 0.15}
M_TRUNK = mat("trunk", (0.30, 0.21, 0.14), 1.0)
M_LEAF = mat("leaves", (0.20, 0.42, 0.16), 1.0)
M_BUSH = mat("bush", (0.22, 0.48, 0.18), 1.0)


# ------------------------------------------------------------------ mesh helpers
class Builder:
    def __init__(self):
        self.v, self.f, self.uv, self.bid = [], [], [], []

    def face(self, verts, uvs=None, bid=0):
        i0 = len(self.v)
        self.v.extend(verts)
        self.f.append(tuple(range(i0, i0 + len(verts))))
        self.uv.extend(uvs if uvs else [(0.0, 0.0)] * len(verts))
        self.bid.extend([float(bid)] * len(verts))

    def obj(self, name, material, col=COL_MAP, with_uv=False):
        if not self.f:
            return None
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        if with_uv:
            layer = me.uv_layers.new(name="UVMap")
            flat = np.array(self.uv, dtype=np.float32).ravel()
            try:
                layer.uv.foreach_set("vector", flat)
            except Exception:
                layer.data.foreach_set("uv", flat)
        if any(self.bid):
            # per-building id (1-based) -> glTF attribute _BID; the runtime G-buffer uses it
            # to outline neighbouring buildings that share a wall plane and a material
            at = me.attributes.new(name="_bid", type="FLOAT", domain="POINT")
            at.data.foreach_set("value", np.array(self.bid, dtype=np.float32))
        me.materials.append(material)
        me.update()
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        return ob


def poly_area(p):
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2


def pip(x, y, pts):
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


# ------------------------------------------------------------------ ground + areas
x0, y0, x1, y1 = S["bounds"]
PAD = 500
g = Builder()
g.face([(x0 - PAD, y0 - PAD, 0), (x1 + PAD, y0 - PAD, 0), (x1 + PAD, y1 + PAD, 0), (x0 - PAD, y1 + PAD, 0)])
g.obj("ground", M_GROUND)

by_kind = {}
for a in S["areas"]:
    by_kind.setdefault(a["kind"], []).append(a)
for kind, lst in by_kind.items():
    b = Builder()
    z = AREA_Z[kind]
    for a in lst:
        b.face([(p[0], p[1], z) for p in a["pts"]])
    b.obj("area_" + kind, AREA_MAT[kind])


# ------------------------------------------------------------------ roads
UV_ROAD = 7.0     # metres per texture repeat


def smooth(pts, rounds=2):
    """Chaikin corner cutting: turns the angular OSM polylines into curves"""
    for _ in range(rounds):
        if len(pts) < 3:
            return pts
        out = [pts[0]]
        for a, c in zip(pts, pts[1:]):
            out.append((a[0] * 0.75 + c[0] * 0.25, a[1] * 0.75 + c[1] * 0.25))
            out.append((a[0] * 0.25 + c[0] * 0.75, a[1] * 0.25 + c[1] * 0.75))
        out.append(pts[-1])
        pts = out
    return pts


def offsets(pts, w):
    n = len(pts)
    left, right = [], []
    for i in range(n):
        p = Vector(pts[i])
        d_in = (p - Vector(pts[i - 1])).normalized() if i > 0 else None
        d_out = (Vector(pts[i + 1]) - p).normalized() if i < n - 1 else None
        if d_in is None:
            d_in = d_out
        if d_out is None:
            d_out = d_in
        t = d_in + d_out
        t = t.normalized() if t.length > 1e-6 else d_out
        nrm = Vector((-t.y, t.x))
        n_in = Vector((-d_in.y, d_in.x))
        m = (w / 2) / max(0.45, nrm.dot(n_in))
        left.append(p + nrm * m)
        right.append(p - nrm * m)
    return left, right


def quad(b, pts4, z, uvs=UV_ROAD):
    b.face([(p[0], p[1], z) for p in pts4], [(p[0] / uvs, p[1] / uvs) for p in pts4])


def ribbon(b, pts, w, z, uvs=UV_ROAD):
    left, right = offsets(pts, w)
    for i in range(len(pts) - 1):
        quad(b, [right[i], right[i + 1], left[i + 1], left[i]], z, uvs)


def disk(b, c, r, z, seg=12, uvs=UV_ROAD):
    quad(b, [(c[0] + r * math.cos(2 * math.pi * k / seg), c[1] + r * math.sin(2 * math.pi * k / seg))
             for k in range(seg)], z, uvs)


def dashes(b, pts, z, dash=3.0, gap=6.0, w=0.18):
    d = 0.0
    for a, c in zip(pts, pts[1:]):
        a, c = Vector(a), Vector(c)
        L = (c - a).length
        if L < 0.01:
            continue
        t = (c - a) / L
        nrm = Vector((-t.y, t.x)) * (w / 2)
        while d < L:
            s, e = a + t * d, a + t * min(L, d + dash)
            b.face([(s.x - nrm.x, s.y - nrm.y, z), (e.x - nrm.x, e.y - nrm.y, z),
                    (e.x + nrm.x, e.y + nrm.y, z), (s.x + nrm.x, s.y + nrm.y, z)])
            d += dash + gap
        d -= L


MAJOR = ("trunk", "primary", "secondary", "tertiary", "trunk_link", "primary_link")
PATHS = ("footway", "path", "steps", "pedestrian", "cycleway")
WALKABLE = ("trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street")
Z_PATH, Z_WALK, Z_KERB, Z_SERVICE, Z_MINOR, Z_MAJOR, Z_MARK = 0.16, 0.18, 0.20, 0.22, 0.24, 0.27, 0.30
b_major, b_minor, b_path, b_mark, b_walk, b_kerb = (Builder() for _ in range(6))
for r in S["roads"]:
    pts = smooth([tuple(p) for p in r["pts"]])
    kind, w = r["kind"], r["w"]
    if kind in MAJOR:
        bb, z = b_major, Z_MAJOR
    elif kind in PATHS:
        bb, z = b_path, Z_PATH
    else:
        bb, z = b_minor, Z_SERVICE if kind == "service" else Z_MINOR
    uvs = 3.0 if kind in PATHS else UV_ROAD
    ribbon(bb, pts, w, z, uvs)
    disk(bb, pts[0], w / 2, z, uvs=uvs)
    disk(bb, pts[-1], w / 2, z, uvs=uvs)
    if kind in WALKABLE:
        # paved footpath on both sides with a painted kerb; they sit just under the
        # carriageway layer, so crossing roads cut clean openings through them
        side = 2.2 if kind in MAJOR else 1.5
        ribbon(b_walk, pts, w + 2 * side, Z_WALK, 3.0)
        disk(b_walk, pts[0], w / 2 + side, Z_WALK, uvs=3.0)
        disk(b_walk, pts[-1], w / 2 + side, Z_WALK, uvs=3.0)
        ribbon(b_kerb, pts, w + 0.5, Z_KERB)
        disk(b_kerb, pts[0], w / 2 + 0.25, Z_KERB)
        disk(b_kerb, pts[-1], w / 2 + 0.25, Z_KERB)
    if kind in ("trunk", "primary", "secondary", "tertiary"):
        dashes(b_mark, pts, Z_MARK)
        left, right = offsets(pts, w - 0.9)                      # solid edge lines
        ribbon(b_mark, [(p.x, p.y) for p in left], 0.14, Z_MARK)
        ribbon(b_mark, [(p.x, p.y) for p in right], 0.14, Z_MARK)
    elif kind in ("residential", "unclassified") and w >= 6:
        dashes(b_mark, pts, Z_MARK, dash=2.0, gap=7.0, w=0.12)
b_walk.obj("sidewalks", M_SIDEWALK, with_uv=True)
b_kerb.obj("kerbs", M_KERB)
b_major.obj("roads_major", M_ROAD, with_uv=True)
b_minor.obj("roads_minor", M_ROAD_MINOR, with_uv=True)
b_path.obj("footpaths", M_PATH, with_uv=True)
b_mark.obj("road_markings", M_MARK)

# boundary walls
bw = Builder()
for wl in S["walls"]:
    for a, c in zip(wl["pts"], wl["pts"][1:]):
        for (p, q) in ((a, c), (c, a)):
            bw.face([(p[0], p[1], 0), (q[0], q[1], 0), (q[0], q[1], 2.2), (p[0], p[1], 2.2)])
bw.obj("boundary_walls", M_PARAPET_BRICK)

# ------------------------------------------------------------------ buildings
walls = {k: Builder() for k in WALL_MAT}
roofs, roofs_c, paras, paras_c, tanks = Builder(), Builder(), Builder(), Builder(), Builder()
for bi, bd in enumerate(S["buildings"]):
    bid = bi + 1
    pts = bd["pts"]
    if poly_area(pts) < 0:
        pts = pts[::-1]
    lv, h, style = bd["levels"], bd["h"], bd["style"]
    hw = min(h, lv * FLOOR)
    wb = walls[style]
    brick = style == "brick"
    for i in range(len(pts)):
        a, c = pts[i], pts[(i + 1) % len(pts)]
        L = math.hypot(c[0] - a[0], c[1] - a[1])
        if L < 0.05:
            continue
        bays = max(1, round(L / FLOOR))
        wb.face([(a[0], a[1], 0), (c[0], c[1], 0), (c[0], c[1], hw), (a[0], a[1], hw)],
                [(0, 0), (bays, 0), (bays, lv), (0, lv)], bid)
        if h > hw + 0.01:
            (paras_c if brick else paras).face(
                [(a[0], a[1], hw), (c[0], c[1], hw), (c[0], c[1], h), (a[0], a[1], h)], bid=bid)
    (roofs_c if brick else roofs).face([(p[0], p[1], h - 0.25) for p in pts], bid=bid)
    # the famous black rooftop water tank
    rnd = random.Random(bd["id"])
    if style not in ("shed", "glass") and rnd.random() < 0.55:
        cx = sum(p[0] for p in pts) / len(pts) + rnd.uniform(-1, 1)
        cy = sum(p[1] for p in pts) / len(pts) + rnd.uniform(-1, 1)
        if pip(cx, cy, pts):
            r, th, zb = 0.75, 1.5, h - 0.25
            ring = [(cx + r * math.cos(2 * math.pi * k / 8), cy + r * math.sin(2 * math.pi * k / 8)) for k in range(8)]
            for k in range(8):
                p, q = ring[k], ring[(k + 1) % 8]
                tanks.face([(p[0], p[1], zb), (q[0], q[1], zb), (q[0], q[1], zb + th), (p[0], p[1], zb + th)], bid=bid)
            tanks.face([(p[0], p[1], zb + th) for p in ring], bid=bid)
for k, wb in walls.items():
    wb.obj("buildings_" + k, WALL_MAT[k], with_uv=True)
roofs.obj("roofs", M_ROOF)
roofs_c.obj("roofs_campus", M_ROOF_BRICK)
paras.obj("parapets", M_PARAPET)
paras_c.obj("parapets_campus", M_PARAPET_BRICK)
tanks.obj("water_tanks", M_TANK)


# ------------------------------------------------------------------ vegetation prototypes
def blob(bm, center, radius, scale=(1, 1, 1), jitter=0.18, subdiv=1, rnd=random):
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    for v in res["verts"]:
        v.co.x = v.co.x * scale[0] * (1 + rnd.uniform(-jitter, jitter)) + center[0]
        v.co.y = v.co.y * scale[1] * (1 + rnd.uniform(-jitter, jitter)) + center[1]
        v.co.z = v.co.z * scale[2] * (1 + rnd.uniform(-jitter, jitter)) + center[2]
    return res


def proto(name, leaf_fn, trunk_h=0.0, trunk_r=0.22, leaf_mat=M_LEAF):
    rnd = random.Random(name)
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    if trunk_h:
        res = bmesh.ops.create_cone(bm, cap_ends=False, segments=5, radius1=trunk_r, radius2=trunk_r * 0.65,
                                    depth=trunk_h, matrix=Matrix.Translation((0, 0, trunk_h / 2)))
        for f in bm.faces:
            f.material_index = 0
    n0 = len(bm.faces)
    leaf_fn(bm, rnd)
    bm.faces.ensure_lookup_table()
    for f in bm.faces[n0:]:
        f.material_index = 1 if trunk_h else 0
    bm.to_mesh(me)
    bm.free()
    if trunk_h:
        me.materials.append(M_TRUNK)
    me.materials.append(leaf_mat)
    ob = bpy.data.objects.new(name, me)
    COL_PROTO.objects.link(ob)
    return ob


def leaves_round(bm, rnd):   # neem / peepal style
    blob(bm, (0, 0, 5.2), 2.5, (1, 1, 0.8), rnd=rnd)
    blob(bm, (1.3, 0.6, 4.3), 1.6, (1, 1, 0.8), rnd=rnd)


def leaves_tall(bm, rnd):    # ashoka style column
    blob(bm, (0, 0, 5.4), 1.25, (1, 1, 3.3), jitter=0.12, rnd=rnd)


def leaves_wide(bm, rnd):    # big spreading canopy
    blob(bm, (0, 0, 5.6), 2.4, (1.2, 1.2, 0.7), rnd=rnd)
    blob(bm, (2.1, 0.4, 5.0), 1.9, (1, 1, 0.7), rnd=rnd)
    blob(bm, (-1.7, -1.2, 4.9), 1.8, (1, 1, 0.7), rnd=rnd)


PROTOS = [proto("proto_tree0", leaves_round, 3.6), proto("proto_tree1", leaves_tall, 2.2, 0.18),
          proto("proto_tree2", leaves_wide, 4.2, 0.3),
          proto("proto_bush", lambda bm, rnd: blob(bm, (0, 0, 0.45), 0.8, (1.1, 1.1, 0.7), rnd=rnd), leaf_mat=M_BUSH)]


def export(path, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    # Draco geometry compression. Quantisation is per mesh, over the mesh's own bounding
    # box: the road/area meshes span ~1.8 km, so 16 position bits = ~2.7 cm steps
    # (12 bits would be ~44 cm and visibly break kerbs and markings). Flat layer meshes
    # keep their exact height because every vertex shares the bbox-min z.
    # Facade UVs run up to ~50 window bays, so texcoords get 14 bits (~0.3 % of a bay).
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                              export_apply=True, export_yup=True, export_attributes=True,
                              export_draco_mesh_compression_enable=True,
                              export_draco_mesh_compression_level=6,
                              export_draco_position_quantization=16,
                              export_draco_normal_quantization=8,
                              export_draco_texcoord_quantization=14,
                              export_draco_generic_quantization=12)
    print("exported", path, os.path.getsize(path), "bytes")


bpy.context.view_layer.update()
export(os.path.join(ROOT, "web", "assets", "veg.glb"), PROTOS)
export(os.path.join(ROOT, "web", "assets", "campus.glb"), list(COL_MAP.objects))

# place instances in the .blend (linked duplicates share the prototype mesh)
for o in PROTOS:
    o.hide_render = True
    o.hide_viewport = True
rnd = random.Random(3)
for t in S["trees"]:
    src = PROTOS[t[3]]
    ob = bpy.data.objects.new("tree", src.data)
    ob.location = (t[0], t[1], 0)
    ob.scale = (t[2], t[2], t[2] * rnd.uniform(0.9, 1.15))
    ob.rotation_euler = (0, 0, rnd.uniform(0, 6.283))
    COL_VEG.objects.link(ob)
for t in S["bushes"]:
    ob = bpy.data.objects.new("bush", PROTOS[3].data)
    ob.location = (t[0], t[1], 0)
    ob.scale = (t[2], t[2], t[2])
    ob.rotation_euler = (0, 0, rnd.uniform(0, 6.283))
    COL_VEG.objects.link(ob)

# ------------------------------------------------------------------ light, camera, render
world = bpy.data.worlds.new("World")
world.use_nodes = True
bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
if bg:
    bg.inputs[0].default_value = (0.55, 0.72, 0.95, 1)
    bg.inputs[1].default_value = 0.6
scene.world = world
sun = bpy.data.lights.new("Sun", "SUN")
sun.energy = 2.6
sun.angle = math.radians(2)
so = bpy.data.objects.new("Sun", sun)
so.rotation_euler = (math.radians(52), 0, math.radians(135))
scene.collection.objects.link(so)
cam = bpy.data.cameras.new("Camera")
cam.lens = 30
cam.clip_end = 6000
co = bpy.data.objects.new("Camera", cam)
scene.collection.objects.link(co)
cx, cy = 0.0, 60.0
co.location = (cx + 620, cy - 900, 560)
co.rotation_euler = (Vector((cx, cy, 0)) - co.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = co
scene.render.resolution_x, scene.render.resolution_y = 1600, 900
scene.render.filepath = os.path.join(MODEL, "preview.png")
try:
    scene.view_settings.view_transform = "Standard"
except Exception:
    pass

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(MODEL, "south_campus.blend"))
print("saved blend")

if "--no-render" not in sys.argv:
    done = False
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"):
        try:
            scene.render.engine = eng
            if eng == "CYCLES":
                scene.cycles.samples = 24
            bpy.ops.render.render(write_still=True)
            print("rendered with", eng)
            done = True
            break
        except Exception as ex:
            print("render failed with", eng, ex)
    if not done:
        print("NO RENDER")
print("BUILD OK")
