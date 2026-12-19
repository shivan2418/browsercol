"""PROTOTYPE (throwaway): ground joins from painted edge sheets, one sheet per ground, plus a coast.

Tiles stay on the grid. Grounds have a fixed order; each one is drawn over the ones below it. Inside, a ground is
its seamless texture; along its border it is a piece cut from its painted edge sheet (art/edge-<ground>.png, a
shape painted on magenta over layout.txt, see guide.py). Pieces are dual-grid cells: one per tile corner, chosen
by which of the four tiles round that corner have the ground. A ground with no sheet yet uses the bare guide.

Sand lies under all land, drawn from its own sheet (art/edge-coast.png) whose outline runs a little way out
into the water tiles, so a strip of sand shows between a ground's edge and the sea: the beach.

Usage: python3 render_edges.py <out.png> [map=all|pair|usa:x0,y0,w,h] [T=64] [grid=1] [shadow=.06] [mix=.6] [labels=1] [minarea=2]
Ground only: forests are drawn as their base ground, hills and mountains as the ground around them.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
OLD = Path('/home/emil/freecol-online-worktrees/proto-topdown-style-a/tools/proto-frame2-ground')
LAY = OLD / 'layers'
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
WATER = {'ocean': 'o', 'highSeas': 'h', 'lake': 'l'}
BASE_OF = {'borealForest': 'tundra', 'broadleafForest': 'prairie', 'coniferForest': 'grassland', 'mixedForest': 'plains',
           'rainForest': 'swamp', 'scrubForest': 'desert', 'tropicalForest': 'savannah', 'wetlandForest': 'marsh'}

out = sys.argv[1]
opt = dict(a.split('=') for a in sys.argv[2:])
T = int(opt.get('T', 64))
SHADOW = float(opt.get('shadow', .06))
MIX = float(opt.get('mix', .6))
PAD = 1                                    # a tile of margin, drawn and cropped off, so the picture's edge is honest
spec = opt.get('map', 'all')
if spec.startswith('usa:'):
    x0, y0, w, h = map(int, spec[4:].split(','))
    full = json.load(open(HERE / 'usa-names.json'))['tiles']
    FH, FW = len(full), len(full[0])
    code = {n: c for c, n in ORDER} | WATER
    land_names = [n for _, n in ORDER]
    names = [[BASE_OF.get(full[min(max(y, 0), FH - 1)][min(max(x, 0), FW - 1)], full[min(max(y, 0), FH - 1)][min(max(x, 0), FW - 1)])
              for x in range(x0 - PAD, x0 + w + PAD)] for y in range(y0 - PAD, y0 + h + PAD)]
    ORIG = [[full[min(max(y, 0), FH - 1)][min(max(x, 0), FW - 1)] for x in range(x0 - PAD, x0 + w + PAD)] for y in range(y0 - PAD, y0 + h + PAD)]
    for _ in range(4):                     # a lake that touches the sea is drawn as part of the sea: an inlet
        for y in range(len(names)):
            for x in range(len(names[0])):
                if names[y][x] == 'lake' and any(0 <= y + dy < len(names) and 0 <= x + dx < len(names[0]) and names[y + dy][x + dx] in ('ocean', 'highSeas')
                                                 for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    names[y][x] = 'ocean'
    for _ in range(3):                     # hills and mountains take the commonest ground around them
        for y in range(len(names)):
            for x in range(len(names[0])):
                if names[y][x] in ('hills', 'mountains'):
                    near = [names[yy][xx] for yy in range(max(0, y - 1), min(len(names), y + 2))
                            for xx in range(max(0, x - 1), min(len(names[0]), x + 2)) if names[yy][xx] in land_names]
                    if near:
                        names[y][x] = max(set(near), key=near.count)
    MAP = [''.join(code.get(n, 'g') for n in row) for row in names]
else:
    rows = MAPS[spec].split()
    MAP = [r[0] * PAD + r + r[-1] * PAD for r in [rows[0]] * PAD + rows + [rows[-1]] * PAD]
MH, MW = len(MAP), len(MAP[0])
assert all(len(r) == MW for r in MAP), [len(r) for r in MAP]
H, W = MH * T, MW * T
rng = np.random.default_rng(5)
grid = np.array([list(r) for r in MAP])


# Colour corrections to painted art, applied to a ground's texture and to its edge sheet alike:
# (how far toward grey, then a multiplier per channel).
TINT = {'plains': (.35, (1.05, 1.12, 1.1)), 'swamp': (0, (1.1, 1.1, 1.1))}


def tint(name, a):
    if name not in TINT:
        return a
    grey, mul = TINT[name]
    return np.clip((a * (1 - grey) + a.mean(-1, keepdims=True) * grey) * np.array(mul, np.float32), 0, 1)


def tex(name, tiles=6):
    px = tiles * T
    own = HERE / 'art' / f'tex-{name}.png'
    t = Image.open(own if own.exists() else LAY / f'{name}.png').convert('RGB').resize((px, px), Image.LANCZOS)
    return np.tile(tint(name, np.asarray(t, np.float32) / 255), (H // px + 1, W // px + 1, 1))[:H, :W]


def noise(wavelength, seed, px_per_tile=None):
    """Smooth value noise in -1..1, `wavelength` in tiles."""
    p = px_per_tile or T
    hh, ww = MH * p, MW * p
    px = max(2, int(wavelength * p))
    g = np.random.default_rng(seed).random((-(-hh // px) + 3, -(-ww // px) + 3)).astype(np.float32)
    big = Image.fromarray(g, 'F').resize((g.shape[1] * px, g.shape[0] * px), Image.BICUBIC)
    return np.asarray(big)[px:px + hh, px:px + ww] * 2 - 1


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blurred(a, r):
    return np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float32) / 255


def wide(mask, sigma_tiles):
    """A tile mask blurred over `sigma_tiles`, at picture size: 'how much of this is nearby'."""
    small = Image.fromarray((mask * 255).astype(np.uint8)).resize((MW * 8, MH * 8), Image.NEAREST)
    return np.asarray(small.filter(ImageFilter.GaussianBlur(sigma_tiles * 8)).resize((W, H), Image.BILINEAR), np.float32) / 255


def rounded(mask, wobble=.12, seed=31, n=2., off=0., fine=0.):
    """The rounded outline of a tile mask, as in guide.py: it crosses each tile edge at its midpoint, or `off`
    tiles further out. n = 2 is a quarter circle at a corner; higher is squarer."""
    P = T * 2
    yy, xx = np.mgrid[0:MH * P, 0:MW * P]
    u, v = (xx + .5) / P - .5, (yy + .5) / P - .5
    cx, cy = np.floor(u).astype(int), np.floor(v).astype(int)
    fx, fy = u - cx, v - cy
    win = np.sin(np.pi * fx) * np.sin(np.pi * fy)
    w2 = np.minimum(1, 3 * win)
    fx = fx + wobble * win * noise(.55, seed, P) + fine * w2 * noise(.16, seed + 2, P)
    fy = fy + wobble * win * noise(.55, seed + 1, P) + fine * w2 * noise(.16, seed + 3, P)
    g = lambda y, x: mask[np.clip(y, 0, MH - 1), np.clip(x, 0, MW - 1)]
    tl, tr, bl, br = g(cy, cx), g(cy, cx + 1), g(cy + 1, cx), g(cy + 1, cx + 1)
    disc = lambda ax, ay, r: (np.abs(fx - ax) ** n + np.abs(fy - ay) ** n) < r ** n
    d = [disc(ax, ay, .5 + off) for ax, ay in ((0, 0), (1, 0), (0, 1), (1, 1))]
    e = [disc(ax, ay, .5 - off) for ax, ay in ((0, 0), (1, 0), (0, 1), (1, 1))]
    k = tl.astype(int) + tr + bl + br
    one = (tl & d[0]) | (tr & d[1]) | (bl & d[2]) | (br & d[3])
    three = ~((~tl & e[0]) | (~tr & e[1]) | (~bl & e[2]) | (~br & e[3]))
    adj = np.where(tl & tr, fy < .5 + off, np.where(bl & br, fy >= .5 - off, np.where(tl & bl, fx < .5 + off, fx >= .5 - off)))
    diag = (tl & br & ~tr & ~bl) | (tr & bl & ~tl & ~br)
    inside = np.where(k == 4, True, np.where(k == 3, three, np.where((k == 1) | diag, one, np.where(k == 2, adj, False))))
    return np.asarray(Image.fromarray((inside * 255).astype(np.uint8)).resize((W, H), Image.LANCZOS), np.float32) / 255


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
    # What magenta is left in a half-keyed pixel shows as pink specks between tufts: take it out of red and blue,
    # and let a mostly-magenta pixel go fully clear.
    spill = np.clip(np.minimum(f[..., 0], f[..., 2]) - f[..., 1], 0, 1)[..., None] * np.array([1, 0, 1], np.float32)
    return f - spill, np.minimum(np.clip((alpha - .25) / .6, 0, 1), 1 - smooth(.05, .28, x))


def case(m, x, y):
    g = lambda yy, xx: 0 <= yy < len(m) and 0 <= xx < len(m[0]) and m[yy][xx]
    return g(y, x) * 1 + g(y, x + 1) * 2 + g(y + 1, x) * 4 + g(y + 1, x + 1) * 8


smask = [[c == 'X' for c in r] for r in SHEET]
variants = {}
for sy in range(G - 1):
    for sx in range(G - 1):
        variants.setdefault(case(smask, sx, sy), []).append((sx, sy))

def pieces(mask, sheet_name, fallback):
    """A tile mask drawn with pieces cut from a painted sheet: colour, alpha, and whether the sheet exists."""
    path = HERE / 'art' / sheet_name
    painted = path.exists()
    sheet = Image.open(path if painted else HERE / 'art' / fallback)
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
    return lay_rgb[T // 2:T // 2 + H, T // 2:T // 2 + W], lay_a[T // 2:T // 2 + H, T // 2:T // 2 + W], painted


letters = [c for c, _ in ORDER]
is_land = np.isin(grid, letters + ['l'])                    # a lake is inland: the sea's shore ignores it
is_lake = grid == 'l'
# --- sand under all land, grey shingle where it is cold: the beach sheet, its edge a little out to sea ----------------
sand = tex('desert')
cold = smooth(.25, .6, wide(np.isin(grid, ['a', 't']), .6))[..., None]
desert = wide(grid == 'd', .3)[..., None]                    # real desert tiles keep their sand whatever is near
cold = cold * (1 - desert) * (grid != 'd').any()
shingle = lambda c: c * (1 - cold) + c.mean(-1, keepdims=True) * np.array([.8, .82, .84], np.float32) * cold
c_rgb, c_a, c_painted = pieces(is_land.tolist(), 'edge-coast.png', 'guide-coast.png')
c_in = smooth(.45, .8, blurred(rounded(is_land, wobble=0, off=-.12), T * .08))[..., None]   # well inside the land: the plain texture
img = shingle(np.where((c_rgb.sum(-1, keepdims=True) > 0) & c_painted, c_rgb * (1 - c_in) + sand * c_in, sand))
sheet_water = smooth(.02, .2, img[..., 2] - img[..., 0])     # the coast sheet's painted water: bluer than sand
covered = np.zeros((H, W), np.float32)                       # where a lake, a ground or a forest lies over the coast sheet

# --- lakes lie under the grounds: grass and reeds grow over the water's edge, and there is no beach ---------------------
if is_lake.any():
    lake = 1 - rounded(~is_lake, seed=41, n=3, off=-.12, fine=.03)   # a little larger than the hole in the grounds
    depth = smooth(.5, .95, wide(is_lake, .7))[..., None]
    lw = tex('lake', 8) * np.array([.62, .9, .8], np.float32)                  # fresh water: greener and duller than the sea
    lw = lw * (1 - depth) + lw * np.array([.6, .8, .85], np.float32) * depth    # darker out in the middle of a big lake
    rim = blurred(lake, T * .07)
    lw = lw + (1 - lw) * (.35 * (1 - smooth(.5, .9, rim)))[..., None]          # a pale line of shallow water at the bank
    img = img * (1 - .3 * smooth(.05, .5, rim) * (1 - lake))[..., None]           # damp ground round the lake
    a = smooth(.4, .6, blurred(lake, T * .02))[..., None]
    img = img * (1 - a) + lw * a
    covered = np.maximum(covered, a[..., 0])

# --- the grounds, lowest first -------------------------------------------------------------------------------------
for i, (ch, name) in enumerate(ORDER[1:], 1):
    if not (grid == ch).any():
        continue
    # A ground also lies under every ground above it, so an upper ground's edge shows this one beneath.
    mask = np.isin(grid, letters[i:]).tolist()
    lay_rgb, lay_a, painted = pieces(mask, f'edge-{name}.png', 'guide-grassland.png')
    lay_rgb = tint(name, lay_rgb)
    # Inside the ground use the seamless texture; the painting only shows in a band along the edge.
    inner = np.clip((blurred(lay_a, T * .13) - .72) / .25, 0, 1)
    lay_a = np.maximum(lay_a, inner)
    has_paint = (lay_rgb.sum(-1, keepdims=True) > 0) & painted
    col = np.where(has_paint, lay_rgb * (1 - inner[..., None]) + tex(name) * inner[..., None], tex(name))
    # A soft shadow under the edge, so the upper ground sits on the lower one.
    sh = np.roll(blurred(lay_a, T * .05), (max(1, T // 24), max(1, T // 32)), (0, 1))
    img = img * (1 - SHADOW * sh[..., None] * (1 - lay_a[..., None]))
    # The two grounds mix over a band either side of the edge, in patches, so the upper one grows out of the lower
    # one and does not lie on it like a cut-out: its colour seeps outward, and the lower ground shows through its rim.
    if MIX:
        spread = blurred(lay_a, T * .2)
        patch = np.clip(1 + .6 * noise(.4, 50 + i) + .3 * noise(.15, 60 + i), 0, 2)
        seep = (MIX * smooth(.08, .5, spread) * patch * (1 - lay_a))[..., None]
        img = img * (1 - np.clip(seep, 0, .8)) + tex(name) * np.clip(seep, 0, .8)
        thin = (MIX * .8 * (1 - smooth(.5, .92, spread)) * (2 - patch) * .5)
        lay_a = lay_a * (1 - np.clip(thin, 0, .7))
    img = img * (1 - lay_a[..., None]) + col * lay_a[..., None]
    covered = np.maximum(covered, lay_a)

# --- forests: a canopy over the ground, from its own sheet, whose edge loosens into single trees ----------------------
if spec.startswith('usa:') and opt.get('forest', 'trees') == 'sheet':
    for name in BASE_OF:
        if not (HERE / 'art' / f'edge-{name}.png').exists():
            continue
        mask = [[n == name for n in row] for row in ORIG]
        if not any(map(any, mask)):
            continue
        lay_rgb, lay_a, _ = pieces(mask, f'edge-{name}.png', 'guide-grassland.png')
        inner = np.clip((blurred(lay_a, T * .13) - .72) / .25, 0, 1)
        lay_a = np.maximum(lay_a, inner)
        col = np.where(lay_rgb.sum(-1, keepdims=True) > 0, lay_rgb * (1 - inner[..., None]) + tex(name) * inner[..., None], tex(name))
        sh = np.roll(blurred(lay_a, T * .06), (max(1, T // 16), max(1, T // 24)), (0, 1))    # the trees' shadow on the ground
        img = img * (1 - .3 * sh[..., None] * (1 - lay_a[..., None]))
        img = img * (1 - lay_a[..., None]) + col * lay_a[..., None]
        covered = np.maximum(covered, lay_a)

# --- forests, hills and mountains: single sprites from the earlier libraries, scattered and drawn back to front -------
# Every tree and hill is whole, so nothing is cut at a tile border, and a wood's edge is simply where the trees thin out.
# --- rivers: one smooth channel per river, drawn on the ground before the trees ---------------------------------------
# The map says which tiles hold a river and which neighbours each joins (usa-rivers.json: bit 0 N, 1 E, 2 S, 3 W,
# 16 = a major river). The channel runs through a point near each tile's centre, corners cut, and widens downstream.
tree_clear = peak_clear = 1.
mouth_fade = 0.
if spec.startswith('usa:') and opt.get('rivers', 'curve') == 'curve':
    RIV = json.load(open(HERE / 'usa-rivers.json'))
    DIRS = ((0, -1), (1, 0), (0, 1), (-1, 0))
    rr = np.random.default_rng(23)
    pos, adj, major, mouth = {}, {}, {}, {}
    lake_mouth = set()                                             # rivers that end in a lake: no flare, the lake is not the sea
    for fy in range(FH):
        for fx in range(FW):
            if RIV[fy][fx]:
                pos[(fx, fy)] = (fx + .5 + rr.uniform(-.1, .1), fy + .5 + rr.uniform(-.1, .1))   # near the tile's middle
                adj[(fx, fy)], major[(fx, fy)] = [], bool(RIV[fy][fx] & 16)
    for (fx, fy) in list(adj):
        for b, (dx, dy) in enumerate(DIRS):
            n = (fx + dx, fy + dy)
            if not RIV[fy][fx] >> b & 1 or not (0 <= n[0] < FW and 0 <= n[1] < FH):
                continue
            if n in adj:
                if n not in adj[(fx, fy)]:
                    adj[(fx, fy)].append(n)
                    adj[n].append((fx, fy))
            elif full[n[1]][n[0]] in WATER and (fx, fy) not in mouth:   # the river runs out into this water tile
                inland = full[n[1]][n[0]] == 'lake' and not any(
                    0 <= n[0] + ex < FW and 0 <= n[1] + ey < FH and full[n[1] + ey][n[0] + ex] in ('ocean', 'highSeas') for ex, ey in DIRS)
                if inland:
                    lake_mouth.add((fx, fy))
                mouth[(fx, fy)] = (fx + .5 + (.5 if inland else .66) * dx, fy + .5 + (.5 if inland else .66) * dy)
                pos[(fx, fy)] = (fx + .5 + .1 * dx, fy + .5 + .1 * dy)
    # Which way is downstream: walk up from the mouths (or, for a river with none, from one of its ends).
    parent, order = {}, []
    roots = list(mouth)
    seen = set()
    def walk(start):
        queue = [start]
        seen.add(start)
        parent[start] = None
        while queue:
            a = queue.pop(0)
            order.append(a)
            for n in adj[a]:
                if n not in seen:
                    seen.add(n)
                    parent[n] = a
                    queue.append(n)
    for a in roots:
        if a not in seen:
            walk(a)
    for a in sorted(adj, key=lambda a: (len(adj[a]) != 1, not major[a])):
        if a not in seen:
            walk(a)
    acc = {a: 1 for a in adj}
    for a in reversed(order):
        if parent[a] is not None:
            acc[parent[a]] += acc[a]
    def half(a):                                                   # half the channel's width at this tile, in tiles
        h = (.028 + .008 * acc[a] ** .5) * RW
        return min(.075 * RW, max(h, .055 * RW) if major[a] else h)
    RW = float(opt.get('rwide', 1.4))
    dist = np.full((H, W), 1e3, np.float32)                        # pixels from the water's edge; below 0 is water
    along = np.zeros((H, W), np.float32)                           # pixels along the river, counted from its mouth
    across = np.zeros((H, W), np.float32)                          # -1 and 1 are the two water's edges, 0 midstream
    far_up = {}                                                    # tiles from the mouth, along the river
    for a in order:
        far_up[a] = 0. if parent[a] is None else far_up[parent[a]] + float(np.hypot(pos[a][0] - pos[parent[a]][0], pos[a][1] - pos[parent[a]][1]))
    REACH = T * .3
    rise = np.ones((H, W), np.float32)                             # 0 where a river rises out of the ground, 1 once it runs
    width = np.zeros((H, W), np.float32)                           # half the channel's width here, in pixels

    # A slow sideways drift bends the whole channel, so a run of tiles in a row is never a ruled line.
    # The river keeps to the middle of its tiles, so it is easy to read; a small zigzag keeps it from being a canal.
    ZIG = float(opt.get('zig', .05))
    SWING, WAVE = float(opt.get('swing', .06)), float(opt.get('wave', .85))   # the zigzag: how far, how long (tiles)
    bend_x = T * ZIG * (noise(.7, 94) + .35 * noise(.3, 95))
    bend_y = T * ZIG * (noise(.7, 96) + .35 * noise(.3, 97))

    def stamp(px, py, hw, s_here, tx, ty, f=1.):
        iy, ix = int(min(max(py, 0), H - 1)), int(min(max(px, 0), W - 1))
        px, py = px + bend_x[iy, ix], py + bend_y[iy, ix]
        r = hw + REACH
        xa, xb, ya, yb = int(max(0, px - r)), int(min(W, px + r + 1)), int(max(0, py - r)), int(min(H, py + r + 1))
        if xa >= xb or ya >= yb:
            return
        yy, xx = np.mgrid[ya:yb, xa:xb]
        d = np.hypot(xx - px, yy - py)
        nearer = d - hw < dist[ya:yb, xa:xb]
        dist[ya:yb, xa:xb][nearer] = (d - hw)[nearer]
        along[ya:yb, xa:xb][nearer] = s_here
        width[ya:yb, xa:xb][nearer] = hw
        rise[ya:yb, xa:xb][nearer] = f
        side = np.sign((xx - px) * ty - (yy - py) * tx)
        # Inside the water the strip is squeezed to the channel's width; the bank beyond keeps its own size.
        across[ya:yb, xa:xb][nearer] = (side * np.where(d < hw, d / hw, 1 + (d - hw) / (T * .075)))[nearer]

    swing_amp = np.clip(1 + .8 * noise(1.6, 101), .75, 1.5)

    def px_of(p):
        return (p[0] - x0 + PAD) * T, (p[1] - y0 + PAD) * T

    def curve(p0, c, p1, w0, wc, w1, s0=0., s1=0., source=False):                # from p0 to p1, bending toward c
        (ax, ay), (cx, cy), (bx, by) = px_of(p0), px_of(c), px_of(p1)
        if max(ax, cx, bx) < -T or min(ax, cx, bx) > W + T or max(ay, cy, by) < -T or min(ay, cy, by) > H + T:
            return
        n = int((np.hypot(cx - ax, cy - ay) + np.hypot(bx - cx, by - cy)) / 1.5) + 2
        for t in np.linspace(0, 1, n):
            u = 1 - t
            tx, ty = 2 * u * (cx - ax) + 2 * t * (bx - cx), 2 * u * (cy - ay) + 2 * t * (by - cy)
            s_t = s0 + (s1 - s0) * t
            ln = max(1e-6, float(np.hypot(tx, ty)))
            qx, qy = u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by
            # Side to side as it goes; how far, and how long each swing is, change along the way.
            strong = swing_amp[int(min(max(qy, 0), H - 1)), int(min(max(qx, 0), W - 1))]
            w_t = u * u * w0 + 2 * u * t * wc + t * t * w1          # a wide river swings further, or it would look straight
            sw = SWING * T * strong * max(1., w_t / .06) * np.sin(2 * np.pi * s_t / WAVE + 1.9 * np.sin(2 * np.pi * s_t / (WAVE * 2.7)) + .8 * np.sin(2 * np.pi * s_t / (WAVE * 1.37)))
            stamp(u * u * ax + 2 * u * t * cx + t * t * bx - ty / ln * sw, u * u * ay + 2 * u * t * cy + t * t * by + tx / ln * sw,
                  (u * u * w0 + 2 * u * t * wc + t * t * w1) * T, (s0 + (s1 - s0) * t) * T, tx, ty,
                  min(1., t / .7) if source else 1.)

    mid = lambda p, q: ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    for a in adj:
        down = parent[a]
        ups = [n for n in adj[a] if parent.get(n) == a]
        ha = half(a)
        sa = far_up[a]
        if a in mouth:                                             # the mouth: the channel flares into the sea or lake
            end, hend, s_end = mouth[a], ha * (1.1 if a in lake_mouth else 2.2), sa - .6
        elif down is not None:
            end, hend, s_end = mid(pos[a], pos[down]), (ha + half(down)) / 2, (sa + far_up[down]) / 2
        else:
            end, hend, s_end = pos[a], ha * .6, sa
        if not ups:                                                # a source: the channel starts as a trickle
            # A source simply stops, at full width, as in the first Civilization: no spike and no pool.
            m_ = mid(pos[a], end)
            k_ = rr.uniform(.1, .2) * rr.choice([-1, 1])
            bent = (m_[0] + k_ * (end[1] - pos[a][1]), m_[1] - k_ * (end[0] - pos[a][0]))
            curve(pos[a], bent, end, ha * .8, ha * .8, hend, sa, s_end)
        main = max(ups, key=lambda n: acc[n]) if ups else None
        for n in ups:
            hn = (ha + half(n)) / 2
            via = pos[a]
            curve(mid(pos[a], pos[n]), via, end, hn, max(hn, ha * .9), hend, (sa + far_up[n]) / 2, s_end)
    # The painted strip (art/river-strips.png: three straight stretches of river with their banks) runs along the
    # channel: along the river is along the strip, and the strip's water is squeezed between the channel's edges.
    sp = np.asarray(Image.open(HERE / 'art' / 'river-strips.png').convert('RGB'), np.float32) / 255
    mg = np.minimum(sp[..., 0], sp[..., 2]) - sp[..., 1]
    sp_a = 1 - np.clip((mg + .02) / .14, 0, 1)
    sp_m = np.clip((mg + .05) / .6, 0, 1)[..., None]
    sp = np.clip((sp - sp_m * np.array([1, 0, 1], np.float32)) / np.maximum(1 - sp_m, .2), 0, 1)
    sp -= np.clip(np.minimum(sp[..., 0], sp[..., 2]) - sp[..., 1], 0, 1)[..., None] * np.array([1, 0, 1], np.float32)
    sp = np.dstack([sp, sp_a])
    SW = sp.shape[1]
    ramp = np.clip(np.minimum(np.arange(SW), SW - 1 - np.arange(SW)) / 120, 0, 1)[None, :, None]
    sp = sp * ramp + np.roll(sp, SW // 2, 1) * (1 - ramp)          # the strip's two ends meet without a seam
    K = 40 / (T * .075)                                            # strip pixels to a picture pixel (40 = its half water)
    sx = (along * K).astype(np.int64) % SW
    off = np.where(np.abs(across) < 1, across * 40, np.sign(across) * (40 + (np.abs(across) - 1) * 40))
    # Which stretch: the stony stream only where the channel is narrow, the deep river where it is wide.
    rel = blurred(width, T * .05) / T
    w_stream, w_deep = 0 * rel, smooth(.05, .07, rel)
    look = np.zeros((H, W, 4), np.float32)
    for cy, wgt in ((171, w_stream), (512, 1 - w_stream - w_deep), (853, w_deep)):
        row = np.clip(cy + off, cy - 110, cy + 110).astype(np.int64)
        look += sp[row, sx] * (np.abs(off) < 108)[..., None] * wgt[..., None]
    near_r = (dist < REACH - 2)[..., None]
    water_a = (look[..., 3:] * near_r)
    # No bank is drawn. The ground's own grass overlaps the water's edge unevenly, and the land along the river is
    # darker and greener, as if the river had shaped it.
    lush = smooth(T * .34, T * .02, dist + T * .1 * noise(1.1, 93))[..., None] * blurred(rise, T * .1)[..., None]
    grey = img.mean(-1, keepdims=True)
    img = img * (1 - .38 * lush) + np.clip(grey * np.array([.7, 1.05, .45], np.float32), 0, 1) * (.38 * lush)
    edge = np.abs(across) + .22 * noise(.07, 99) + .12 * noise(.2, 100)
    water_a = water_a * smooth(1.02, .8, edge)[..., None] * smooth(.05, .9, rise)[..., None]
    rgb = look[..., :3]
    rgb = (rgb * .55 + rgb.mean(-1, keepdims=True) * .45) * np.array([.82, .9, .93], np.float32)   # a little duller and darker than the sea
    img = img * (1 - water_a) + rgb * water_a
    # At a mouth the sea comes a little way up the channel, so the river opens into it.
    mouth_fade = np.zeros((H, W), np.float32)
    yy, xx = np.mgrid[0:H, 0:W]
    for a, m in mouth.items():
        mx, my = px_of(m)
        if -T < mx < W + T and -T < my < H + T:
            np.maximum(mouth_fade, smooth(T * .75, T * .3, np.hypot(xx - mx - bend_x, yy - my - bend_y)), out=mouth_fade)
    mouth_fade = (mouth_fade * smooth(T * .02, -T * .02, dist))[..., None]
    covered = np.maximum(covered, water_a[..., 0])
    # Trees stay off the water, and off the strip just south of it that their crowns would hide.
    south = dist.copy()
    for k in range(2, int(T * .4), 2):
        np.minimum(south, np.roll(dist, k, 0) + k * .12, out=south)
    tree_clear = smooth(T * .02, T * .1, south)
    peak_clear = smooth(0, T * .16, dist)


# --- rivers: painted pieces, one per river tile, chosen by which neighbours the tile joins ------------------------------
# art/river-minor.png is a painted 6x6 sheet of river tiles (river_guide.py); layout-river.json gives each cell's joins.
if spec.startswith('usa:') and opt.get('rivers', 'curve') == 'sheet':     # an earlier try: one painted piece per tile
    RIV = json.load(open(HERE / 'usa-rivers.json'))
    cells = np.array(json.load(open(HERE / 'art' / 'layout-river.json')))
    sheet = Image.open(HERE / 'art' / 'river-minor.png')
    CP = sheet.width / cells.shape[1]
    r_rgb, r_a = key(sheet.resize((cells.shape[1] * T, cells.shape[0] * T), Image.LANCZOS))
    rr = np.random.default_rng(23)
    lay_rgb, lay_a = np.zeros((H, W, 3), np.float32), np.zeros((H, W), np.float32)
    for my in range(MH):
        for mx in range(MW):
            fx, fy = mx + x0 - PAD, my + y0 - PAD
            m = RIV[fy][fx] & 15 if 0 <= fx < FW and 0 <= fy < FH else 0
            if not m:
                continue
            ys, xs = np.nonzero(cells == m)
            i = rr.integers(len(ys))
            sy, sx = ys[i] * T, xs[i] * T
            lay_rgb[my * T:(my + 1) * T, mx * T:(mx + 1) * T] = r_rgb[sy:sy + T, sx:sx + T]
            lay_a[my * T:(my + 1) * T, mx * T:(mx + 1) * T] = r_a[sy:sy + T, sx:sx + T]
    img = img * (1 - lay_a[..., None]) + lay_rgb * lay_a[..., None]
    covered = np.maximum(covered, lay_a)
    # Trees stay off the river, and off the strip just south of it that their crowns would hide.
    core = blurred(lay_a, T * .05)
    south = core.copy()
    for k in range(2, int(T * .32), 2):
        np.maximum(south, np.roll(core, k, 0) * (1 - k / (T * .5)), out=south)
    tree_clear = 1 - smooth(.25, .6, south)
    peak_clear = 1 - smooth(.2, .6, blurred(lay_a, T * .1))


SPECIES = {'coniferForest': ['fir'], 'borealForest': ['boreal'], 'broadleafForest': ['oak'] * 24 + ['autumn'],
           'mixedForest': ['oak', 'fir'], 'tropicalForest': ['palm', 'jungle'], 'rainForest': ['jungle'],
           'scrubForest': ['scrub'], 'wetlandForest': ['swamp']}
SPACING = {'scrubForest': .3, 'borealForest': .22, 'wetlandForest': .22}          # tiles between trees; default below
TREES, RELIEF = HERE / 'art' / 'trees', HERE / 'art' / 'relief'
if spec.startswith('usa:') and opt.get('forest', 'trees') == 'trees':
    trng = np.random.default_rng(11)
    todo = []                                                      # (y of the base, x, file, scale, flipped, kind)
    shade = np.zeros((H, W), np.float32)
    # Big woods have clearings and thin patches: a slow noise lowers how thickly trees stand.
    thick = .25 + .75 * smooth(-.8, -.3, noise(2.2, 81) + .45 * noise(.7, 82))
    for name, species in SPECIES.items():
        mask = np.array([[n == name for n in row] for row in ORIG])
        if not mask.any():
            continue
        soft = blurred(rounded(mask, seed=71, n=3, fine=.04), T * .09) * thick
        forest_soft = soft
        soft = soft * tree_clear
        if name != 'scrubForest':                                  # scrub is too thin to shade the sand
            shade = np.maximum(shade, blurred(forest_soft, T * .12))
        files = [f for sp in species for f in sorted(TREES.glob(f'{sp}-*.png'))]
        step = SPACING.get(name, .17) * float(opt.get('spacing', 1))
        for gy in np.arange(0, MH, step):
            for gx in np.arange(0, MW, step):
                x, y = (gx + trng.uniform(-.45, .45) * step) * T, (gy + trng.uniform(-.45, .45) * step) * T
                if not (0 <= x < W and 0 <= y < H) or soft[int(y), int(x)] < trng.uniform(.35, .75):
                    continue
                todo.append((y, x, files[trng.integers(len(files))], trng.uniform(.8, 1.15), trng.random() < .5, 'tree'))
    # Hills and mountains: a few overlapping mounds or peaks a tile, of clearly different sizes.
    dry = wide(np.isin(grid, ['d']), .8)                           # desert country: its mountains are bare mesas
    for name, stem, step, lo, hi in (('hills', 'hill', .42, .7, 1.3), ('mountains', 'mountain', .6, .75, 1.35)):
        mask = np.array([[n == name for n in row] for row in ORIG])
        if not mask.any():
            continue
        soft = blurred(rounded(mask, seed=75, n=3, fine=.04), T * .09) * peak_clear
        if name == 'mountains':
            shade = np.maximum(shade, .8 * blurred(soft, T * .15))
        files = sorted(RELIEF.glob(f'{stem}-*.png'))
        mesas = sorted(RELIEF.glob('mesa-*.png'))
        for gy in np.arange(0, MH, step):
            for gx in np.arange(0, MW, step):
                x, y = (gx + trng.uniform(-.4, .4) * step) * T, (gy + trng.uniform(-.4, .4) * step) * T
                if not (0 <= x < W and 0 <= y < H) or soft[int(y), int(x)] < trng.uniform(.4, .6):
                    continue
                hot = stem == 'mountain' and dry[int(y), int(x)] > trng.uniform(.25, .45)
                pick = mesas if hot else files
                todo.append((y, x, pick[trng.integers(len(pick))], trng.uniform(lo, hi), trng.random() < .5, 'mesa' if hot else stem))
    img = img * (1 - .28 * shade[..., None])                       # the forest floor, and a mountain's foot, are in shade
    ground = np.asarray(Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(T * .3)), np.float32)
    canvas = Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).convert('RGBA')
    cache = {}
    SIZE = {'tree': float(opt.get('tree', .44)) * T / 180,        # a 180-pixel tree stands this many tiles tall
            'hill': .8 * T / 200, 'mountain': 1.25 * T / 300, 'mesa': 1.0 * T / 230}   # sheet pixels to tiles, by kind
    for y, x, f, sc, flip, kind in sorted(todo, key=lambda t: t[0]):
        key_ = (f, round(sc * 6), flip)
        if key_ not in cache:
            im = Image.open(f).convert('RGBA')
            k = SIZE[kind] * key_[1] / 6
            im = im.resize((max(2, round(im.width * k)), max(2, round(im.height * k))), Image.LANCZOS)
            cache[key_] = im.transpose(Image.FLIP_LEFT_RIGHT) if flip else im
        im = cache[key_]
        if kind == 'hill':                                         # a hill takes the colour of the ground it stands on
            a = np.asarray(im, np.float32)
            own = (a[..., :3] * a[..., 3:]).sum((0, 1)) / max(1, a[..., 3].sum())
            here = ground[int(y), int(x)]
            a[..., :3] = np.clip(a[..., :3] * (here / np.maximum(own, 1)), 0, 255)
            far = np.abs(here / 255 - own / 255).max()             # on ground unlike grass, lose the grass's own hue too
            a[..., :3] = a[..., :3] * (1 - min(.5, 1.6 * far)) + a[..., :3].mean(-1, keepdims=True) * here / max(1, here.mean()) * min(.5, 1.6 * far)
            im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), 'RGBA')
        up = .93 if kind == 'tree' else .72
        canvas.alpha_composite(im, (max(0, int(x - im.width / 2)), max(0, int(y - im.height * up))),
                               (max(0, -int(x - im.width / 2)), max(0, -int(y - im.height * up))))
    img = np.asarray(canvas.convert('RGB'), np.float32) / 255
    covered = np.maximum(covered, smooth(.2, .6, shade))

# --- water: surf and shallows follow the beach sheet's own ragged edge ------------------------------------------------
if not is_land.all():
    near = wide(is_land, .75)
    deep = smooth(.3, .7, wide(grid == 'h', 1.6) + .08 * noise(2.5, 17))[..., None]
    water = tex('ocean', 8) * (1 - .75 * deep) + tex('highSeas', 8) * (.75 * deep)
    lag_tex = tex('lake', 8) * np.array([.72, 1.02, 1.06], np.float32)        # the lake texture as clear shallow water
    reach = 1 + .45 * noise(1.3, 12) + .2 * noise(.45, 13)                     # how far the shallows run out varies
    lagoon = smooth(.06, .5, blurred(c_a, T * .42) * reach)[..., None]
    water = water * (1 - .28 * smooth(.03, .5, near)[..., None]) + lag_tex * (.28 * smooth(.03, .5, near)[..., None])
    water = water * (1 - .85 * lagoon) + lag_tex * (.85 * lagoon)
    # The sheet paints the waterline itself: wet sand, foam and the first shallow water. It fades out into the sea.
    wet = sheet_water * (1 - covered)
    # Painted water is kept by the waterline (foam, the palest water) and becomes the sea's own shallows a little
    # further out, so no piece's water shows a seam against its neighbour's.
    far = wet * smooth(.75, .3, blurred(1 - wet, T * .1))
    img = img * (1 - far[..., None]) + lag_tex * far[..., None]
    shore = smooth(.55, 1., blurred(c_a, T * .11))[..., None] * (1 - mouth_fade)
    img = water * (1 - shore) + img * shore

img = img[PAD * T:(MH - PAD) * T, PAD * T:(MW - PAD) * T]
if opt.get('labels') == '1':
    # Name each connected area of one terrain, at the tile of it nearest its middle. Where the real map has
    # something this ground-only picture does not draw (forest, hills), say what it is drawn as.
    from PIL import ImageDraw, ImageFont
    letter_name = {c: n for c, n in ORDER} | {v: k for k, v in WATER.items()}
    drawn = [[letter_name[c] for c in r] for r in MAP]
    real = ORIG if spec.startswith('usa:') else drawn
    pic = Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8))
    d = ImageDraw.Draw(pic)
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', max(10, T // 5))
    seen = set()
    for y in range(PAD, MH - PAD):
        for x in range(PAD, MW - PAD):
            if (y, x) in seen:
                continue
            area, todo = [], [(y, x)]
            seen.add((y, x))
            while todo:
                cy, cx = todo.pop()
                area.append((cy, cx))
                for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                    if PAD <= ny < MH - PAD and PAD <= nx < MW - PAD and (ny, nx) not in seen and real[ny][nx] == real[y][x]:
                        seen.add((ny, nx))
                        todo.append((ny, nx))
            if len(area) < int(opt.get('minarea', 2)):
                continue
            my, mx = sum(a for a, _ in area) / len(area), sum(b for _, b in area) / len(area)
            ty, tx = min(area, key=lambda a: (a[0] - my) ** 2 + (a[1] - mx) ** 2)
            text = real[y][x] if real[y][x] == drawn[ty][tx] else f'{real[y][x]}\n(as {drawn[ty][tx]})'
            d.multiline_text(((tx - PAD + .5) * T, (ty - PAD + .5) * T), text, font=font, anchor='mm', align='center',
                             fill='white', stroke_width=max(2, T // 24), stroke_fill='black', spacing=1)
    img = np.asarray(pic, np.float32) / 255
if opt.get('grid') == '1':
    img = img.copy()
    img[::T] *= .75
    img[:, ::T] *= .75
Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(out)
print(out, img.shape[1], img.shape[0])
