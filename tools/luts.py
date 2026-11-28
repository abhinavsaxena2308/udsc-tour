"""Colour-grading LUTs for the three time-of-day presets.

Writes, for each of morning / noon / evening:
  data/luts/lut-<name>.cube          editable source (Resolve / Photoshop / ffmpeg can open it)
  web/assets/lut/lut-<name>.png      32x32x32 LUT as a 1024x32 strip: pixel (r + b*32, g)

The grade is display-referred (sRGB in, sRGB out) and is applied after tone mapping.
Palette: dusty warm Delhi highlights, shadows cool but never blue (sun 0xfff1d6,
sky fill 0xcfe3ff in the scene). The runtime applies them at ~70 % strength
(LUT3DEffect blend opacity), so the real sky scattering survives the grade.

Run:  python tools/luts.py
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZE = 32


def lum(c):
    return c[..., 0:1] * 0.2126 + c[..., 1:2] * 0.7152 + c[..., 2:3] * 0.0722


def smooth(x):
    return x * x * (3 - 2 * x)


def contrast(c, k, pivot=0.45):
    """soft S-curve around a pivot; k=0 is identity"""
    return np.clip(pivot + (c - pivot) * (1 + k) - k * (c - pivot) ** 3 * 2.2, 0, 1)


def saturate(c, s):
    l = lum(c)
    return np.clip(l + (c - l) * s, 0, 1)


def split_tone(c, shadow, highlight, balance=0.5):
    l = lum(c)
    w_hi = smooth(np.clip((l - balance * 0.6) / (1 - balance * 0.6), 0, 1))
    w_lo = 1 - smooth(np.clip(l / (balance * 1.2), 0, 1))
    return np.clip(c + w_hi * np.array(highlight) + w_lo * np.array(shadow), 0, 1)


def lift_gamma_gain(c, lift=(0, 0, 0), gamma=(1, 1, 1), gain=(1, 1, 1)):
    c = c * np.array(gain) + np.array(lift) * (1 - c)
    return np.clip(c, 0, 1) ** (1 / np.array(gamma))


def grade_noon(c):
    # high key, low saturation, bright: Delhi midday glare
    c = lift_gamma_gain(c, lift=(0.03, 0.03, 0.028), gamma=(1.06, 1.06, 1.05), gain=(1.02, 1.01, 0.99))
    c = split_tone(c, shadow=(-0.006, 0.002, 0.010), highlight=(0.030, 0.016, -0.018))
    c = contrast(c, -0.04)
    return saturate(c, 0.9)


def grade_morning(c):
    c = lift_gamma_gain(c, lift=(0.025, 0.028, 0.035), gain=(0.99, 0.99, 1.0))     # soft hazy blacks
    c = split_tone(c, shadow=(-0.006, 0.004, 0.016), highlight=(0.036, 0.012, -0.004), balance=0.55)
    c = contrast(c, 0.02)
    return saturate(c, 0.96)


def grade_evening(c):
    # strong warm highlights, magenta-leaning shadows, golden
    c = split_tone(c, shadow=(0.018, -0.010, 0.022), highlight=(0.070, 0.026, -0.050), balance=0.45)
    c = lift_gamma_gain(c, gamma=(1.02, 0.99, 0.95), gain=(1.03, 0.99, 0.93))
    c = contrast(c, 0.16)
    return saturate(c, 1.12)


GRADES = {"morning": grade_morning, "noon": grade_noon, "evening": grade_evening}


def identity():
    a = np.linspace(0, 1, SIZE, dtype=np.float64)
    b, g, r = np.meshgrid(a, a, a, indexing="ij")       # index order [b][g][r]
    return np.stack([r, g, b], axis=-1)


def write_cube(path, name, lut):
    with open(path, "w", newline="\n") as f:
        f.write(f'TITLE "South Campus {name}"\nLUT_3D_SIZE {SIZE}\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n')
        # .cube order: red changes fastest, then green, then blue
        for v in lut.reshape(-1, 3):
            f.write(f"{v[0]:.6f} {v[1]:.6f} {v[2]:.6f}\n")


def write_strip(path, lut):
    img = np.zeros((SIZE, SIZE * SIZE, 3), dtype=np.uint8)
    for b in range(SIZE):
        img[:, b * SIZE:(b + 1) * SIZE] = np.round(lut[b] * 255)     # rows = g, cols = r
    Image.fromarray(img, "RGB").save(path, optimize=True)


os.makedirs(os.path.join(ROOT, "data", "luts"), exist_ok=True)
os.makedirs(os.path.join(ROOT, "web", "assets", "lut"), exist_ok=True)
base = identity()
for name, fn in GRADES.items():
    lut = fn(base.copy())
    write_cube(os.path.join(ROOT, "data", "luts", f"lut-{name}.cube"), name, lut)
    png = os.path.join(ROOT, "web", "assets", "lut", f"lut-{name}.png")
    write_strip(png, lut)
    d = np.abs(lut - base)
    print(f"{name:8s} mean shift {d.mean() * 255:5.2f}/255  max {d.max() * 255:5.1f}/255  png {os.path.getsize(png)} bytes")
