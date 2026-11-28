"""Real tree positions from the Meta / WRI 1 m global canopy-height map (CC BY 4.0).

Downloads only the window covering the map area, then finds tree tops as local
height maxima.  Run:  python tools/trees.py   ->  data/trees.json
Needs: pip install rasterio
"""
import json, math, os
import numpy as np
import rasterio
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/123121303.tif"
S, W, N, E = 28.5745, 77.1550, 28.5905, 77.1690
LAT0, LON0 = (S + N) / 2, (W + E) / 2
MY = 111320.0
MX = MY * math.cos(math.radians(LAT0))
CACHE = os.path.join(ROOT, "data", "chm.npy")

with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", AWS_NO_SIGN_REQUEST="YES"):
    with rasterio.open(URL) as ds:
        b = transform_bounds("EPSG:4326", ds.crs, W, S, E, N)
        win = from_bounds(*b, transform=ds.transform)
        tr = ds.window_transform(win)
        if os.path.exists(CACHE):
            chm = np.load(CACHE)
        else:
            chm = ds.read(1, window=win)
            np.save(CACHE, chm)
res, x0, y0 = tr.a, tr.c, tr.f
h = chm.astype(np.float32)
H, Wd = h.shape


def box(a, r):
    """mean filter of radius r using shifted sums"""
    out = np.zeros_like(a)
    p = np.pad(a, r, mode="edge")
    for dy in range(2 * r + 1):
        for dx in range(2 * r + 1):
            out += p[dy:dy + H, dx:dx + Wd]
    return out / (2 * r + 1) ** 2


def is_peak(a, r):
    p = np.pad(a, r, mode="constant", constant_values=-1)
    peak = np.ones(a.shape, dtype=bool)
    for dy in range(2 * r + 1):
        for dx in range(2 * r + 1):
            if dy == r and dx == r:
                continue
            peak &= a >= p[dy:dy + H, dx:dx + Wd]
    return peak


def local(col, row):
    xm = x0 + (col + 0.5) * res
    ym = y0 - (row + 0.5) * res
    lon = math.degrees(xm / 6378137.0)
    lat = math.degrees(2 * math.atan(math.exp(ym / 6378137.0)) - math.pi / 2)
    return (lon - LON0) * MX, (lat - LAT0) * MY


def pick(mask, heights, spacing, grid=None, out=None):
    """greedy thinning, tallest first, so crowns don't overlap too much"""
    rows, cols = np.nonzero(mask)
    order = np.argsort(-heights[rows, cols], kind="stable")
    grid = {} if grid is None else grid
    out = [] if out is None else out
    for i in order:
        r, c = int(rows[i]), int(cols[i])
        hh = float(chm[r, c])
        x, y = local(c, r)
        gap = spacing(hh)
        k = (int(x // 10), int(y // 10))
        ok = True
        for a in (-1, 0, 1):
            for bb in (-1, 0, 1):
                for q in grid.get((k[0] + a, k[1] + bb), ()):
                    if (q[0] - x) ** 2 + (q[1] - y) ** 2 < max(gap, q[2]) ** 2:
                        ok = False
                        break
                if not ok:
                    break
            if not ok:
                break
        if ok:
            grid.setdefault(k, []).append((x, y, gap))
            out.append([round(x, 1), round(y, 1), round(hh, 1)])
    return out


sm = box(h, 1) + np.random.default_rng(1).random(h.shape, dtype=np.float32) * 0.01  # break ties
tgrid, trees = {}, []
pick(is_peak(sm, 3) & (chm >= 4), sm, lambda hh: max(6.0, 0.62 * hh), tgrid, trees)
n_peaks = len(trees)
# closed canopy (woods) has few distinct tops, so fill the remaining canopy at crown spacing
fill = np.zeros(chm.shape, dtype=bool)
fill[1::3, 1::3] = True
pick(fill & (chm >= 5), sm, lambda hh: max(6.5, 0.55 * hh), tgrid, trees)
print("tree tops", n_peaks, "+ canopy fill", len(trees) - n_peaks)
bushes = pick(is_peak(sm, 2) & (chm >= 1) & (chm < 3), sm, lambda hh: 4.0)
json.dump({"source": "Meta/WRI Global Canopy Height 1m (CC BY 4.0)", "trees": trees, "bushes": bushes},
          open(os.path.join(ROOT, "data", "trees.json"), "w"), separators=(",", ":"))
print("canopy >=3m: %.0f%% of area" % ((chm >= 3).mean() * 100))
print("trees", len(trees), "bushes", len(bushes))
print("height hist", np.histogram([t[2] for t in trees], bins=[4, 7, 10, 13, 16, 30])[0])
