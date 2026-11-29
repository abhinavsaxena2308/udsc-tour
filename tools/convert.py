"""OSM (Overpass JSON) -> scene.json in local metres.

x = east, y = north, origin at the middle of the area.
Run:  python tools/convert.py
"""
import json, math, os, random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "osm_raw.json")
DST = os.path.join(ROOT, "web", "assets", "scene.json")

S, W, N, E = 28.5745, 77.1550, 28.5905, 77.1690
LAT0, LON0 = (S + N) / 2, (W + E) / 2
MY = 111320.0
MX = 111320.0 * math.cos(math.radians(LAT0))
random.seed(7)

# The real campus takes too long to walk, so ground distances are compressed: every x/y is
# multiplied by HS (relative distances between places stay the same). Heights, people,
# vehicles and trees keep their real size. Roads shrink by the same factor (RS): wider roads
# ran into the buildings that line them (OSM buildings sit right at the kerb), so narrow
# colony lanes now fit one car each way with little room to spare.
HS = 0.5
RS = 0.5


def xy(lat, lon):
    return ((lon - LON0) * MX * HS, (lat - LAT0) * MY * HS)


BX0, BY0 = xy(S, W)
BX1, BY1 = xy(N, E)

# Campus boundary traced from the user's reference screenshot
# (pixel coords; view centre 28.5830833,77.1602583 at px 960,565; ~2.13 m/px)
_PX = [(1122, 247), (1150, 290), (1190, 325), (1240, 347), (1243, 400), (1240, 465),
       (1195, 520), (1140, 570), (1125, 610), (1118, 660), (1100, 700), (1065, 745),
       (1030, 815), (1000, 880), (960, 930), (900, 940), (830, 935), (850, 900),
       (862, 850), (868, 790), (885, 720), (910, 680), (935, 640), (955, 580),
       (955, 540), (940, 500), (905, 465)]
MPP = 2.13
CAMPUS = []
for px, py in _PX:
    lat = 28.5830833 - (py - 565) * MPP / MY
    lon = 77.1602583 + (px - 960) * MPP / MX
    CAMPUS.append(xy(lat, lon))


def r2(p):
    return [round(p[0], 2), round(p[1], 2)]


def area(pts):
    a = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        a += x1 * y2 - x2 * y1
    return a / 2


def centroid(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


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


def seg_dist(px, py, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    t = 0 if l2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def inb(p, pad=0.0):
    return BX0 - pad <= p[0] <= BX1 + pad and BY0 - pad <= p[1] <= BY1 + pad


def ring(geom):
    pts = [xy(g["lat"], g["lon"]) for g in geom]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    # drop duplicate neighbours
    out = []
    for p in pts:
        if not out or math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > 0.05:
            out.append(p)
    if len(out) > 2 and area(out) < 0:
        out.reverse()  # make counter-clockwise
    return out


def stitch(ways):
    """join open member ways into closed rings"""
    segs = [[(g["lat"], g["lon"]) for g in w] for w in ways if w]
    rings = []
    while segs:
        cur = segs.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == cur[-1]:
                    cur += s[1:]; segs.pop(i); changed = True; break
                if s[-1] == cur[-1]:
                    cur += s[::-1][1:]; segs.pop(i); changed = True; break
        if len(cur) > 3:
            rings.append([{"lat": a, "lon": b} for a, b in cur])
    return rings


def name_of(t):
    return t.get("name:en") or t.get("name") or ""


data = json.load(open(SRC, encoding="utf-8"))
els = data["elements"]

ROAD_W = {"trunk": 16, "trunk_link": 8, "primary": 14, "primary_link": 7, "secondary": 11,
          "secondary_link": 6, "tertiary": 9, "tertiary_link": 6, "residential": 6.5,
          "unclassified": 6.5, "living_street": 5.5, "service": 4.5, "pedestrian": 4,
          "footway": 2, "path": 1.8, "steps": 2, "cycleway": 2, "track": 3}
AREA_KIND = {}
buildings, roads, areas, walls, pois, osm_trees = [], [], [], [], [], []
college_polys = []


def add_building(eid, t, pts):
    if len(pts) < 3:
        return
    c = centroid(pts)
    if not inb(c):
        return
    a = abs(area(pts)) / (HS * HS)   # real footprint area, for the size rules below
    if a < 6:
        return
    rnd = random.Random(eid)
    kind = t.get("building", "yes")
    lv = None
    try:
        lv = int(float(t.get("building:levels")))
    except (TypeError, ValueError):
        pass
    h = None
    try:
        h = float(str(t.get("height", "")).replace("m", "").strip())
    except ValueError:
        pass
    if lv is None:
        if h:
            lv = max(1, round(h / 3.3))
        elif kind in ("greenhouse", "roof", "shed", "garage", "hut", "kiosk"):
            lv = 1
        elif kind == "house":
            lv = 2
        elif kind in ("apartments", "dormitory"):
            lv = rnd.choice([4, 4, 5])
        elif a > 1800:
            lv = rnd.choice([3, 4, 4, 5])
        elif a > 400:
            lv = rnd.choice([2, 3, 3, 4])
        else:
            lv = rnd.choice([1, 2, 2, 3])
    lv = max(1, min(lv, 14))
    if not h:
        h = lv * 3.3 + 0.9
    in_campus = pip(c[0], c[1], CAMPUS) or any(pip(c[0], c[1], p) for p in college_polys)
    if kind in ("greenhouse", "roof", "shed"):
        style = "shed"
    elif in_campus or kind in ("university", "college", "dormitory", "school"):
        style = "brick"
    elif kind in ("commercial", "retail", "office"):
        style = "glass"
    else:
        style = rnd.choice(["cream", "cream", "yellow", "grey", "pink", "white"])
    buildings.append({"id": eid, "name": name_of(t), "kind": kind, "levels": lv,
                      "h": round(h, 2), "style": style, "campus": in_campus,
                      "pts": [r2(p) for p in pts]})


# first pass: college grounds (needed for building style)
for e in els:
    t = e.get("tags", {})
    if e["type"] == "way" and t.get("amenity") in ("college", "university", "school") and "building" not in t:
        p = ring(e.get("geometry", []))
        if len(p) > 2:
            college_polys.append(p)

for e in els:
    t = e.get("tags", {})
    if not t:
        continue
    if e["type"] == "node":
        p = xy(e["lat"], e["lon"])
        if not inb(p):
            continue
        if t.get("natural") == "tree":
            osm_trees.append(p)
        nm = name_of(t)
        kind = t.get("amenity") or t.get("shop") or t.get("tourism") or t.get("leisure") or \
            t.get("railway") or t.get("highway") or t.get("barrier") or t.get("office")
        if nm and kind:
            pois.append({"name": nm, "kind": kind, "x": round(p[0], 1), "y": round(p[1], 1)})
        continue
    if e["type"] == "relation":
        if t.get("type") != "multipolygon":
            continue
        outers = [m.get("geometry") for m in e.get("members", [])
                  if m.get("type") == "way" and m.get("role") in ("outer", "")]
        for rg in stitch(outers):
            pts = ring(rg)
            if "building" in t:
                add_building(e["id"], t, pts)
            elif t.get("natural") == "water" or t.get("leisure") in ("park", "garden") or \
                    t.get("landuse") in ("grass", "forest", "meadow") or t.get("natural") == "wood":
                kind = "water" if t.get("natural") == "water" else "park"
                if len(pts) > 2 and inb(centroid(pts), 300):
                    areas.append({"kind": kind, "name": name_of(t), "pts": [r2(p) for p in pts]})
        continue
    geom = e.get("geometry")
    if not geom:
        continue
    closed = len(geom) > 3 and geom[0] == geom[-1]
    if "building" in t and closed:
        add_building(e["id"], t, ring(geom))
        continue
    hw = t.get("highway")
    if hw in ROAD_W and t.get("area") != "yes":
        pts = [xy(g["lat"], g["lon"]) for g in geom]
        w = ROAD_W[hw]
        try:
            lanes = int(t.get("lanes", 0))
            if lanes and hw not in ("footway", "path", "steps"):
                w = max(w, lanes * 3.4)
        except ValueError:
            pass
        w = round(max(1.2, w * RS), 2)
        # one-way traffic (OSM oneway=yes/-1, roundabouts are implied one-way); traffic.js reads it
        ow = t.get("oneway")
        oneway = 1 if ow in ("yes", "true", "1") or t.get("junction") == "roundabout" else -1 if ow == "-1" else 0
        # split at the bbox edge
        run = []
        for p in pts + [None]:
            if p is not None and inb(p, 40):
                run.append(p)
            else:
                if len(run) > 1:
                    road = {"kind": hw, "name": name_of(t), "w": w,
                            "bridge": t.get("bridge") == "yes",
                            "pts": [r2(q) for q in run]}
                    if oneway:
                        road["oneway"] = oneway
                    roads.append(road)
                run = []
        continue
    if t.get("barrier") in ("wall", "fence") and not closed:
        pts = [xy(g["lat"], g["lon"]) for g in geom]
        pts = [p for p in pts if inb(p)]
        if len(pts) > 1:
            walls.append({"kind": t["barrier"], "pts": [r2(p) for p in pts]})
        continue
    if closed:
        kind = None
        if t.get("natural") == "water" or t.get("water"):
            kind = "water"
        elif t.get("leisure") in ("park", "garden") or t.get("landuse") in ("forest", "meadow") or \
                t.get("natural") in ("wood", "scrub"):
            kind = "park"
        elif t.get("landuse") in ("grass", "village_green", "recreation_ground") or t.get("natural") == "grassland":
            kind = "grass"
        elif t.get("leisure") == "pitch":
            kind = "pitch"
        elif t.get("leisure") == "playground":
            kind = "playground"
        elif t.get("amenity") == "parking":
            kind = "parking"
        elif t.get("amenity") in ("college", "university", "school"):
            kind = "college"
        elif hw == "pedestrian" or (hw and t.get("area") == "yes"):
            kind = "plaza"
        if kind:
            pts = ring(geom)
            if len(pts) > 2 and inb(centroid(pts), 300):
                a = {"kind": kind, "name": name_of(t), "pts": [r2(p) for p in pts]}
                if kind == "pitch":
                    a["sport"] = t.get("sport", "")
                areas.append(a)
                if name_of(t) and kind in ("park", "college", "pitch") and inb(centroid(pts)):
                    c = centroid(pts)
                    pois.append({"name": name_of(t), "kind": kind, "x": round(c[0], 1), "y": round(c[1], 1)})

for b in buildings:
    if b["name"]:
        c = centroid(b["pts"])
        pois.append({"name": b["name"], "kind": "building", "x": round(c[0], 1),
                     "y": round(c[1], 1), "h": b["h"]})

# de-duplicate POIs with the same name close together
seen, upois = [], []
for p in pois:
    if any(q["name"] == p["name"] and math.hypot(q["x"] - p["x"], q["y"] - p["y"]) < 120 * HS for q in seen):
        continue
    seen.append(p)
    upois.append(p)
pois = upois

# ---------------------------------------------------------------- vegetation
CELL = 30.0


def cell(x, y):
    return (int(math.floor(x / CELL)), int(math.floor(y / CELL)))


bgrid, rgrid = {}, {}
for b in buildings:
    xs = [p[0] for p in b["pts"]]
    ys = [p[1] for p in b["pts"]]
    c0 = cell(min(xs) - 3, min(ys) - 3)
    c1 = cell(max(xs) + 3, max(ys) + 3)
    for i in range(c0[0], c1[0] + 1):
        for j in range(c0[1], c1[1] + 1):
            bgrid.setdefault((i, j), []).append(b)
for r in roads:
    for a, b in zip(r["pts"], r["pts"][1:]):
        c0 = cell(min(a[0], b[0]) - 12, min(a[1], b[1]) - 12)
        c1 = cell(max(a[0], b[0]) + 12, max(a[1], b[1]) + 12)
        for i in range(c0[0], c1[0] + 1):
            for j in range(c0[1], c1[1] + 1):
                rgrid.setdefault((i, j), []).append((a, b, r["w"]))

water = [a["pts"] for a in areas if a["kind"] == "water"]
pitches = [a["pts"] for a in areas if a["kind"] in ("pitch", "parking", "plaza", "playground")]


def near_building(x, y, pad):
    for b in bgrid.get(cell(x, y), []):
        pts = b["pts"]
        if pip(x, y, pts):
            return True
        for i in range(len(pts)):
            if seg_dist(x, y, pts[i], pts[(i + 1) % len(pts)]) < pad:
                return True
    return False


def near_road(x, y, pad):
    for a, b, w in rgrid.get(cell(x, y), []):
        if seg_dist(x, y, a, b) < w / 2 + pad:
            return True
    return False


def free(x, y, bpad=2.0, rpad=1.0):
    if not inb((x, y), -4):
        return False
    if near_building(x, y, bpad) or near_road(x, y, rpad):
        return False
    if any(pip(x, y, w) for w in water) or any(pip(x, y, p) for p in pitches):
        return False
    return True


trees, bushes = [], []
tgrid = {}


def put_tree(x, y, kind, smin=0.8, smax=1.35, gap=4.5):
    k = (int(x // gap), int(y // gap))
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            for q in tgrid.get((k[0] + i, k[1] + j), []):
                if math.hypot(q[0] - x, q[1] - y) < gap:
                    return
    tgrid.setdefault(k, []).append((x, y))
    trees.append([round(x, 1), round(y, 1), round(random.uniform(smin, smax), 2), kind])


def synthetic_vegetation():
    for p in osm_trees:
        put_tree(p[0], p[1], 0)


    def scatter(pts, per_m2, fn):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        x0, x1 = max(min(xs), BX0), min(max(xs), BX1)
        y0, y1 = max(min(ys), BY0), min(max(ys), BY1)
        if x1 <= x0 or y1 <= y0:
            return
        n = int((x1 - x0) * (y1 - y0) * per_m2)
        for _ in range(n):
            x, y = random.uniform(x0, x1), random.uniform(y0, y1)
            if pip(x, y, pts):
                fn(x, y)


    # parks: dense trees + bushes
    for a in areas:
        if a["kind"] == "park":
            scatter(a["pts"], 1 / 95.0, lambda x, y: free(x, y) and put_tree(x, y, random.choice([0, 0, 1, 2])))
            scatter(a["pts"], 1 / 160.0, lambda x, y: free(x, y, 1.0, 0.5) and bushes.append(
                [round(x, 1), round(y, 1), round(random.uniform(0.7, 1.5), 2)]))
        elif a["kind"] == "grass":
            scatter(a["pts"], 1 / 420.0, lambda x, y: free(x, y) and put_tree(x, y, random.choice([0, 1])))

    # avenue trees along streets
    for r in roads:
        if r["kind"] in ("footway", "path", "steps", "service", "pedestrian", "trunk_link", "primary_link") or r["bridge"]:
            continue
        step = 15.0 if r["kind"] in ("trunk", "primary", "secondary", "tertiary") else 19.0
        off = r["w"] / 2 + 2.6
        carry = random.uniform(0, step)
        for a, b in zip(r["pts"], r["pts"][1:]):
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = math.hypot(dx, dy)
            if L < 0.5:
                continue
            nx, ny = -dy / L, dx / L
            d = carry
            while d < L:
                for side in (1, -1):
                    x = a[0] + dx * d / L + nx * off * side + random.uniform(-0.8, 0.8)
                    y = a[1] + dy * d / L + ny * off * side + random.uniform(-0.8, 0.8)
                    if random.random() < 0.82 and free(x, y, 1.6, 1.4):
                        put_tree(x, y, random.choice([0, 0, 1]), 0.85, 1.25, 6.0)
                d += step
            carry = d - L

    # campus + college grounds: scattered trees, hedges near buildings
    grounds = [CAMPUS] + college_polys
    for g in grounds:
        scatter(g, 1 / 330.0, lambda x, y: free(x, y, 3.0, 1.5) and put_tree(x, y, random.choice([0, 0, 1, 2])))
    for b in buildings:
        if not b["campus"] or b["style"] == "shed":
            continue
        pts = b["pts"]
        for i in range(len(pts)):
            a, c = pts[i], pts[(i + 1) % len(pts)]
            dx, dy = c[0] - a[0], c[1] - a[1]
            L = math.hypot(dx, dy)
            if L < 9:
                continue
            nx, ny = dy / L, -dx / L  # outward for CCW rings
            d = 2.5
            while d < L - 2:
                if random.random() < 0.55:
                    x, y = a[0] + dx * d / L + nx * 1.6, a[1] + dy * d / L + ny * 1.6
                    if free(x, y, 0.8, 0.8):
                        bushes.append([round(x, 1), round(y, 1), round(random.uniform(0.6, 1.0), 2)])
                d += 3.2
    # light scatter everywhere else (back yards, colony greens)
    for _ in range(1500):
        x, y = random.uniform(BX0, BX1), random.uniform(BY0, BY1)
        if free(x, y, 2.5, 1.5):
            put_tree(x, y, random.choice([0, 1, 2]), 0.7, 1.15, 7.0)



REAL = os.path.join(ROOT, "data", "trees.json")
if os.path.exists(REAL):
    # real tree positions + heights (satellite canopy-height map, see tools/trees.py)
    real = json.load(open(REAL))
    TOP = {0: 7.2, 1: 9.4, 2: 7.4}   # height of each tree prototype at scale 1
    # positions are real metres: compress them like everything else. Trees keep their real
    # size, so with distances halved they would stand 4x as dense; keep the tallest ones and
    # drop any tree closer than a canopy's width to one already kept
    spaced = {}
    def room(x, y, gap):
        k = (int(x // gap), int(y // gap))
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for q in spaced.get((k[0] + i, k[1] + j, gap), []):
                    if math.hypot(q[0] - x, q[1] - y) < gap:
                        return False
        spaced.setdefault((k[0], k[1], gap), []).append((x, y))
        return True
    for x, y, hh in sorted(real["trees"], key=lambda t: -t[2]):
        x, y = round(x * HS, 1), round(y * HS, 1)
        if not free(x, y, 0.6, -0.5) or not room(x, y, 4.0):
            continue
        rnd = random.Random(int(x * 10) * 100003 + int(y * 10))
        kind = 2 if hh >= 13 else (1 if hh < 8 and rnd.random() < 0.35 else 0)
        trees.append([x, y, round(max(0.45, hh / TOP[kind]), 2), kind])
    for x, y, hh in real["bushes"]:
        x, y = round(x * HS, 1), round(y * HS, 1)
        if free(x, y, 0.5, 0.3) and room(x, y, 2.2):
            bushes.append([x, y, round(0.6 + hh * 0.3, 2)])
    print("vegetation: real canopy data")
else:
    synthetic_vegetation()
    print("vegetation: synthetic (run tools/trees.py for real data)")

scene = {
    "origin": {"lat": LAT0, "lon": LON0},
    "bounds": [round(BX0, 1), round(BY0, 1), round(BX1, 1), round(BY1, 1)],
    "campus": [r2(p) for p in CAMPUS],
    "buildings": buildings, "roads": roads, "areas": areas, "walls": walls,
    "trees": trees, "bushes": bushes, "pois": pois,
}
os.makedirs(os.path.dirname(DST), exist_ok=True)
json.dump(scene, open(DST, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("size m: %.0f x %.0f" % (BX1 - BX0, BY1 - BY0))
for k in ("buildings", "roads", "areas", "walls", "trees", "bushes", "pois"):
    print(k, len(scene[k]))
import collections
print(collections.Counter(a["kind"] for a in areas))
print(collections.Counter(b["style"] for b in buildings))
print("campus buildings", sum(b["campus"] for b in buildings))
print("POIs:", "; ".join(p["name"] for p in pois)[:1800])
print("bytes", os.path.getsize(DST))
