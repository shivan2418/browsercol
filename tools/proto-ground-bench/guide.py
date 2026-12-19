"""PROTOTYPE (throwaway): the layout guide an edge sheet is painted over, from layout.txt.

The outline crosses every tile edge at its midpoint, at a right angle, so any two pieces fit together. Between
those crossings it is a quarter circle at a corner and a straight line along an edge, pushed about by noise that
fades to nothing at the piece's own border, so no two pieces have quite the same shape.

Usage: python3 guide.py <name> <r,g,b> [wobble in tiles, default .15]"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
L = (HERE / 'layout.txt').read_text().split()
G = len(L)
name, col = sys.argv[1], tuple(map(int, sys.argv[2].split(',')))
A = float(sys.argv[3]) if len(sys.argv) > 3 else .15
m = np.array([[c == 'X' for c in r] for r in L])
P = 256                                                   # guide pixels per tile before the final downscale
yy, xx = np.mgrid[0:G * P, 0:G * P]
u, v = (xx + .5) / P - .5, (yy + .5) / P - .5            # dual-cell coordinates: an integer is a tile centre
cx, cy = np.floor(u).astype(int), np.floor(v).astype(int)
fx, fy = u - cx, v - cy


def noise(wavelength, seed):
    r = np.random.default_rng(seed)
    px = int(wavelength * P)
    n = G * P // px + 3
    g = Image.fromarray(r.random((n, n)).astype(np.float32), 'F').resize((n * px, n * px), Image.BICUBIC)
    return np.asarray(g)[px:px + G * P, px:px + G * P] * 2 - 1


w = np.sin(np.pi * fx) * np.sin(np.pi * fy)
fx, fy = fx + A * w * noise(.55, 1), fy + A * w * noise(.55, 2)
g = lambda y, x: m[np.clip(y, 0, G - 1), np.clip(x, 0, G - 1)]
tl, tr, bl, br = g(cy, cx), g(cy, cx + 1), g(cy + 1, cx), g(cy + 1, cx + 1)
disc = lambda ax, ay: ((fx - ax) ** 2 + (fy - ay) ** 2) < .25
d = [disc(0, 0), disc(1, 0), disc(0, 1), disc(1, 1)]
n = tl.astype(int) + tr + bl + br
one = (tl & d[0]) | (tr & d[1]) | (bl & d[2]) | (br & d[3])
three = ~((~tl & d[0]) | (~tr & d[1]) | (~bl & d[2]) | (~br & d[3]))
adj = np.where(tl & tr, fy < .5, np.where(bl & br, fy >= .5, np.where(tl & bl, fx < .5, fx >= .5)))
diag = (tl & br & ~tr & ~bl) | (tr & bl & ~tl & ~br)
inside = np.where(n == 4, True, np.where(n == 3, three, np.where((n == 1) | diag, one, np.where(n == 2, adj, False))))
a = np.asarray(Image.fromarray((inside * 255).astype(np.uint8)).resize((1024, 1024), Image.LANCZOS), np.float32)[..., None] / 255
im = a * np.array(col, np.float32) + (1 - a) * np.array((255, 0, 255), np.float32)
Image.fromarray(im.astype(np.uint8)).save(HERE / 'art' / f'guide-{name}.png')
