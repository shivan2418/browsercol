"""PROTOTYPE (throwaway): the layout guide an edge sheet is painted over, from layout.txt.

The outline crosses every tile edge at its midpoint, at a right angle, so any two pieces fit together. Between
those crossings it is a quarter circle at a corner and a straight line along an edge, pushed about by noise that
fades to nothing at the piece's own border, so no two pieces have quite the same shape.

Usage: python3 guide.py <name> <r,g,b> [wobble in tiles, default .15] [off=0] [n=2] [fine=0]
off pushes the outline that far (in tiles) out from the shape, n > 2 makes the corners squarer, and fine adds
a small-scale raggedness on top of the wobble. The coast's sand uses all three."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
L = (HERE / 'layout.txt').read_text().split()
G = len(L)
name, col = sys.argv[1], tuple(map(int, sys.argv[2].split(',')))
A = float(sys.argv[3]) if len(sys.argv) > 3 else .15
opt = dict(a.split('=') for a in sys.argv[4:])
OFF, N, FINE = float(opt.get('off', 0)), float(opt.get('n', 2)), float(opt.get('fine', 0))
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
w2 = np.minimum(1, 3 * w)
fx = fx + A * w * noise(.55, 1) + FINE * w2 * (noise(.16, 3) + .6 * noise(.07, 5))
fy = fy + A * w * noise(.55, 2) + FINE * w2 * (noise(.16, 4) + .6 * noise(.07, 6))
g = lambda y, x: m[np.clip(y, 0, G - 1), np.clip(x, 0, G - 1)]
tl, tr, bl, br = g(cy, cx), g(cy, cx + 1), g(cy + 1, cx), g(cy + 1, cx + 1)
disc = lambda ax, ay, r: (np.abs(fx - ax) ** N + np.abs(fy - ay) ** N) < r ** N
d = [disc(0, 0, .5 + OFF), disc(1, 0, .5 + OFF), disc(0, 1, .5 + OFF), disc(1, 1, .5 + OFF)]
e = [disc(0, 0, .5 - OFF), disc(1, 0, .5 - OFF), disc(0, 1, .5 - OFF), disc(1, 1, .5 - OFF)]
n = tl.astype(int) + tr + bl + br
one = (tl & d[0]) | (tr & d[1]) | (bl & d[2]) | (br & d[3])
# Where two tiles touch only at a corner the shapes are pinched (exponent 1.5), so water stays between them.
dd = [(np.abs(fx - ax) ** 1.5 + np.abs(fy - ay) ** 1.5) < (.5 + OFF) ** 1.5 for ax, ay in ((0, 0), (1, 0), (0, 1), (1, 1))]
two = (tl & dd[0]) | (tr & dd[1]) | (bl & dd[2]) | (br & dd[3])
three = ~((~tl & e[0]) | (~tr & e[1]) | (~bl & e[2]) | (~br & e[3]))
adj = np.where(tl & tr, fy < .5 + OFF, np.where(bl & br, fy >= .5 - OFF, np.where(tl & bl, fx < .5 + OFF, fx >= .5 - OFF)))
diag = (tl & br & ~tr & ~bl) | (tr & bl & ~tl & ~br)
inside = np.where(n == 4, True, np.where(n == 3, three, np.where(n == 1, one, np.where(diag, two, np.where(n == 2, adj, False)))))
a = np.asarray(Image.fromarray((inside * 255).astype(np.uint8)).resize((1024, 1024), Image.LANCZOS), np.float32)[..., None] / 255
im = a * np.array(col, np.float32) + (1 - a) * np.array((255, 0, 255), np.float32)
Image.fromarray(im.astype(np.uint8)).save(HERE / 'art' / f'guide-{name}.png')
