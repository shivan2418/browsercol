"""PROTOTYPE (throwaway): the layout guide for a painted sheet of river pieces.
Usage: python3 river_guide.py <name> [half=.06] [seed=3]   writes art/guide-<name>.png and art/layout-<name>.json

A 6x6 grid of tiles holds a made-up river network in which every way a tile can join its four neighbours occurs.
The channel crosses each tile edge at its middle, at a right angle and at a fixed width, so any two pieces join;
inside the tile it bends freely. The layout file gives each cell's connections (bit 0 N, 1 E, 2 S, 3 W)."""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
name = sys.argv[1]
opt = dict(a.split('=') for a in sys.argv[2:])
HALF, SEED = float(opt.get('half', .06)), int(opt.get('seed', 3))
N, C = 6, 256
DIRS = ((0, -1), (1, 0), (0, 1), (-1, 0))
rng = np.random.default_rng(SEED)
best = None
for _ in range(20000):                                   # a network with all 15 joins, as evenly spread as it comes
    m = np.zeros((N, N), int)
    for y in range(N):
        for x in range(N):
            if x + 1 < N and rng.random() < .42:
                m[y, x] |= 2; m[y, x + 1] |= 8
            if y + 1 < N and rng.random() < .42:
                m[y, x] |= 4; m[y + 1, x] |= 1
    counts = np.bincount(m.ravel(), minlength=16)[1:]
    if counts.min() >= 1 and (best is None or counts.min() * 100 - counts.max() > best[0]):
        best = (counts.min() * 100 - counts.max(), m.copy())
m = best[1]
S = N * C
dist = np.full((S, S), 1e3, np.float32)
yy, xx = np.mgrid[0:S, 0:S]

def stamp(px, py, hw):
    r = hw + 4
    xa, xb, ya, yb = int(max(0, px - r)), int(min(S, px + r + 1)), int(max(0, py - r)), int(min(S, py + r + 1))
    d = np.hypot(xx[ya:yb, xa:xb] - px, yy[ya:yb, xa:xb] - py) - hw
    np.minimum(dist[ya:yb, xa:xb], d, out=dist[ya:yb, xa:xb])

for y in range(N):
    for x in range(N):
        if not m[y, x]:
            continue
        arms = [b for b in range(4) if m[y, x] >> b & 1]
        cx, cy = x + .5 + rng.uniform(-.16, .16), y + .5 + rng.uniform(-.16, .16)
        if len(arms) == 1:                               # a spring: the channel ends a little short of the middle
            dx, dy = DIRS[arms[0]]
            cx, cy = x + .5 - .1 * dx + rng.uniform(-.1, .1), y + .5 - .1 * dy + rng.uniform(-.1, .1)
        for b in arms:
            dx, dy = DIRS[b]
            ex, ey = x + .5 + .5 * dx, y + .5 + .5 * dy
            kx, ky = ex - .3 * dx + rng.uniform(-.05, .05) * abs(dy), ey - .3 * dy + rng.uniform(-.05, .05) * abs(dx)
            side = rng.uniform(-.12, .12)                # a swing to one side on the way in
            for t in np.linspace(0, 1, 220):
                u = 1 - t
                px = u * u * ex + 2 * u * t * kx + t * t * cx
                py = u * u * ey + 2 * u * t * ky + t * t * cy
                sw = side * np.sin(np.pi * t) * (t > 0)
                px, py = px + sw * abs(dy) * (1 - t * .0), py + sw * abs(dx)
                hw = HALF * (1 - .75 * t ** 2) if len(arms) == 1 else HALF * (1 + .12 * np.sin(np.pi * t))
                stamp(px * C, py * C, hw * C)
img = np.zeros((S, S, 3), np.float32)
img[...] = (255, 0, 255)
a = np.clip(.5 - dist, 0, 1)[..., None]
img = img * (1 - a) + np.array((40, 120, 220), np.float32) * a
Image.fromarray(img.astype(np.uint8)).save(HERE / 'art' / f'guide-{name}.png')
json.dump(m.tolist(), open(HERE / 'art' / f'layout-{name}.json', 'w'))
print(np.bincount(m.ravel(), minlength=16).tolist())
