"""PROTOTYPE (throwaway): ground joins from painted edge sheets, one sheet per ground.

Tiles stay on the grid. Grounds have a fixed order; each one is drawn over the ones below it. Inside, a ground is
its seamless texture; along its border it is a piece cut from its painted edge sheet (art/edge-<ground>.png, a
shape painted on magenta over layout.txt, see guide.py). Pieces are dual-grid cells: one per tile corner, chosen
by which of the four tiles round that corner have the ground. A ground with no sheet yet uses the bare guide.

Usage: python3 render_edges.py <out.png> [map=all|pair] [T=64] [grid=1] [shadow=.18] [only=grassland,plains]
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
LAY = Path('/home/emil/freecol-online-worktrees/proto-topdown-style-a/tools/proto-frame2-ground/layers')
SHEET = (HERE / 'layout.txt').read_text().split()
G = len(SHEET)
MAPS = {'pair': """
dddddddddddddddddddd
ddppppppdddddggggddd
dpppppppppddgggggggd
dppggggpppddgggpgggd
dppgggggppppggppgggd
dppgdgggpppppppppggd
dpppggggppdddpppgggd
ddppppgppddgddppggdd
dddpppppddddddpppddd
ddddppddddpdddddgddd
dddddddddddddddddddd""", 'all': """
aaaaattttttttttttttttaaaaa
aaatttttggggttttttgggttaaa
atttttggggggggttggggggttta
tttggggggppggggggggrrgggtt
ttgggggpppppgggggrrrrrrggt
tggggpppppdppggggrrrrrrrgg
gggppppdddddppggrrgrrrsrgg
ggpppppdddddpggggrrrrsssrg
ggmpppppdddppgmmggrrsssssg
gmmmgppppppggmmmmggsssssgg
gmwmmggppgggmmwwmmgsswwsgg
ggmmmgggggggmwwwmmgsswwwsg
gggmgggdgggggmmmmggssswssg
gggggggggpggggggggggsssggg"""}
# Lowest first: each ground lies over the ones before it.
ORDER = [('d', 'desert'), ('t', 'tundra'), ('p', 'plains'), ('r', 'prairie'), ('s', 'savannah'), ('g', 'grassland'),
         ('m', 'marsh'), ('w', 'swamp'), ('a', 'arctic')]

out = sys.argv[1]
opt = dict(a.split('=') for a in sys.argv[2:])
MAP = MAPS[opt.get('map', 'all')].split()
T = int(opt.get('T', 64))
SHADOW = float(opt.get('shadow', .18))
ONLY = opt.get('only', '').split(',') if opt.get('only') else None
MH, MW = len(MAP), len(MAP[0])
assert all(len(r) == MW for r in MAP), [len(r) for r in MAP]
H, W = MH * T, MW * T
rng = np.random.default_rng(5)


def tex(name, tiles=6):
    px = tiles * T
    t = np.asarray(Image.open(LAY / f'{name}.png').convert('RGB').resize((px, px), Image.LANCZOS), np.float32) / 255
    return np.tile(t, (H // px + 1, W // px + 1, 1))[:H, :W]


def key(sheet):
    """Magenta background to alpha. A pixel is ground mixed with magenta (1, 0, 1). For ground, green is at least
    min(red, blue); for magenta it is far below. How far a pixel sits between the two is its magenta share."""
    p = np.asarray(sheet.convert('RGB'), np.float32) / 255
    x = np.minimum(p[..., 0], p[..., 2]) - p[..., 1]
    delta = float(np.percentile(-x[x < .3], 10))
    m = np.clip((x + delta) / (1 + delta), 0, 1)
    m = np.clip((m - .04) / .9, 0, 1)
    alpha = 1 - m
    f = np.clip((p - m[..., None] * np.array([1, 0, 1], np.float32)) / np.maximum(alpha, .15)[..., None], 0, 1)
    return f, alpha


def case(m, x, y):
    g = lambda yy, xx: 0 <= yy < len(m) and 0 <= xx < len(m[0]) and m[yy][xx]
    return g(y, x) * 1 + g(y, x + 1) * 2 + g(y + 1, x) * 4 + g(y + 1, x + 1) * 8


def blurred(a, r):
    return np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float32) / 255


smask = [[c == 'X' for c in r] for r in SHEET]
variants = {}
for sy in range(G - 1):
    for sx in range(G - 1):
        variants.setdefault(case(smask, sx, sy), []).append((sx, sy))

letters = [c for c, _ in ORDER]
img = tex(ORDER[0][1])
for i, (ch, name) in enumerate(ORDER[1:], 1):
    if not any(ch in row for row in MAP):
        continue
    # A ground also lies under every ground above it, so an upper ground's edge shows this one beneath.
    here = set(letters[i:])
    mask = [[c in here for c in row] for row in MAP]
    path = HERE / 'art' / f'edge-{name}.png'
    painted = path.exists() and (ONLY is None or name in ONLY)
    sheet = Image.open(path if painted else HERE / 'art' / 'guide-grassland.png')
    S = sheet.width / G
    rgb, alpha = key(sheet)
    rgb8, a8 = Image.fromarray((rgb * 255).astype(np.uint8)), Image.fromarray((alpha * 255).astype(np.uint8))
    lay_rgb = np.zeros((H + T, W + T, 3), np.float32)
    lay_a = np.zeros((H + T, W + T), np.float32)
    for y in range(-1, MH):
        for x in range(-1, MW):
            k = case(mask, x, y)
            if k == 0:
                continue
            py, px = (y + 1) * T, (x + 1) * T                       # the canvas has half a tile of margin
            if k == 15:
                lay_a[py:py + T, px:px + T] = 1
                continue
            sx, sy = variants[k][rng.integers(len(variants[k]))]
            box = ((sx + .5) * S, (sy + .5) * S, (sx + 1.5) * S, (sy + 1.5) * S)
            lay_rgb[py:py + T, px:px + T] = np.asarray(rgb8.resize((T, T), Image.LANCZOS, box=box), np.float32) / 255
            lay_a[py:py + T, px:px + T] = np.asarray(a8.resize((T, T), Image.LANCZOS, box=box), np.float32) / 255
    lay_rgb, lay_a = lay_rgb[T // 2:T // 2 + H, T // 2:T // 2 + W], lay_a[T // 2:T // 2 + H, T // 2:T // 2 + W]
    # Inside the ground use the seamless texture; the painting only shows in a band along the edge.
    inner = np.clip((blurred(lay_a, T * .13) - .72) / .25, 0, 1)
    lay_a = np.maximum(lay_a, inner)
    has_paint = (lay_rgb.sum(-1, keepdims=True) > 0) & painted
    col = np.where(has_paint, lay_rgb * (1 - inner[..., None]) + tex(name) * inner[..., None], tex(name))
    # A soft shadow under the edge, so the upper ground sits on the lower one.
    sh = np.roll(blurred(lay_a, T * .05), (max(1, T // 24), max(1, T // 32)), (0, 1))
    img = img * (1 - SHADOW * sh[..., None] * (1 - lay_a[..., None]))
    img = img * (1 - lay_a[..., None]) + col * lay_a[..., None]

if opt.get('grid') == '1':
    img = img.copy()
    img[::T] *= .75
    img[:, ::T] *= .75
Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(out)
print(out, W, H)
