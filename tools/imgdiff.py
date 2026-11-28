"""Compare two renders: mean absolute difference, % of pixels changed, PSNR.
Usage: python tools/imgdiff.py before.png after.png [diff_out.png]"""
import sys, math
from PIL import Image, ImageChops
a = Image.open(sys.argv[1]).convert("RGB")
b = Image.open(sys.argv[2]).convert("RGB")
d = ImageChops.difference(a, b)
px = list(d.getdata())
n = len(px)
mad = sum(sum(p) for p in px) / (n * 3)
changed = sum(1 for p in px if max(p) > 24) / n * 100
mse = sum(sum(c * c for c in p) for p in px) / (n * 3)
psnr = 99.0 if mse == 0 else 10 * math.log10(255 ** 2 / mse)
print(f"{sys.argv[2].split('/')[-1]}: mean abs diff {mad:.2f}/255, pixels changed >24: {changed:.2f}%, PSNR {psnr:.1f} dB")
if len(sys.argv) > 3:
    d.point(lambda v: min(255, v * 4)).save(sys.argv[3])
