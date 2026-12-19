"""PROTOTYPE (throwaway): a benchmark for Top-down ground, drawn from tile data.

One question: how far may a terrain border stray from the tile lines before tiles stop reading as tiles?
Each terrain's tile mask is blurred (rounds corners), sampled at a slightly displaced position (edges wander a
little), and the strongest terrain wins with a narrow, ragged blend. Coast, beach and shallows come from the
same land mask. No trees, hills or mountains: ground only.

Usage: python3 render.py <out.png> <map: test | usa:x0,y0,w,h> [key=value ...]
  keys: sigma (corner rounding, tiles), keep (extra weight for lone tiles), a1 (slow wander, tiles), a2 (fine wobble, tiles), grid=1, T (tile px)
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

OLD = Path('/home/emil/freecol-online-worktrees/proto-topdown-style-a/tools/proto-frame2-ground')
LAY = OLD / 'layers'
TEST = """
hhhoooooooooooooooottttaaa
hhoooggggggooooooottttttaa
hoooggggppggoooootttgttttt
hooggggppppgggoooggggggttt
ooogglgpppppgggggggrrrgggt
ooogggppppdppggggrrrrrrggg
oooggpppdddppgoggrrgrrrrgg
ooooggppdddpggooggrrrrsrgg
oooooggpppppgoooogrrrsssgg
ooogoogggppggoooooggssssgg
oooooooggggmmooooogsssssgo
ooooooooggmmmmoooggsswwsoo
hooooooooommwmmoogsswwwsoo
hhoooooooooomwmooosswwsooo
hhhooooooooooooooooossoooo
hhhhoooooooooooooooooooooo
""".replace(' ', 'o').split()
CODE = {'g': 'grassland', 'p': 'plains', 'r': 'prairie', 's': 'savannah', 'd': 'desert', 't': 'tundra', 'a': 'arctic',
        'm': 'marsh', 'w': 'swamp', 'o': 'ocean', 'h': 'highSeas', 'l': 'lake'}
BASE_OF = {'borealForest': 'tundra', 'broadleafForest': 'prairie', 'coniferForest': 'grassland', 'mixedForest': 'plains',
           'rainForest': 'swamp', 'scrubForest': 'desert', 'tropicalForest': 'savannah', 'wetlandForest': 'marsh'}
LAND = ['grassland', 'plains', 'prairie', 'savannah', 'desert', 'tundra', 'arctic', 'marsh', 'swamp']
WATER = ['ocean', 'highSeas', 'lake']

out, mapspec = sys.argv[1], sys.argv[2]
opt = dict(a.split('=') for a in sys.argv[3:])
T = int(opt.get('T', 64))
SIGMA, A1, A2 = float(opt.get('sigma', .38)), float(opt.get('a1', .10)), float(opt.get('a2', .03))
KEEP = float(opt.get('keep', .11))
# Land joins: LS is how wide the mix between two grounds is, PN how much it breaks into patches, EDGE how soft each
# patch's rim is, LW how much of the coast's wander the joins follow (0 = joins sit on the tile lines).
LS, PN, EDGE, LW = (float(opt.get(k, d)) for k, d in (('ls', .3), ('pn', .3), ('edge', .06), ('lw', 0)))
PAD = 2  # tiles of margin rendered and cropped, so the picture's edge behaves like map interior

if mapspec == 'test':
    names = [[CODE[c] for c in row] for row in TEST]
else:
    x0, y0, w, h = map(int, mapspec.split(':')[1].split(','))
    full = json.load(open(OLD / 'usa-names.json'))['tiles']
    names = [[BASE_OF.get(t, t) for t in row[x0:x0 + w]] for row in full[y0:y0 + h]]
    # Hills and mountains take the commonest ground around them: this picture is ground only.
    for _ in range(3):
        for y in range(h):
            for x in range(w):
                if names[y][x] in ('hills', 'mountains'):
                    near = [names[y + dy][x + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)
                            if 0 <= y + dy < h and 0 <= x + dx < w and names[y + dy][x + dx] in LAND]
                    if near:
                        names[y][x] = max(set(near), key=near.count)
    names = [[t if t in LAND + WATER else 'grassland' for t in row] for row in names]
MH, MW = len(names), len(names[0])
assert all(len(r) == MW for r in names), [len(r) for r in names]
names = [[r[min(max(x, 0), MW - 1)] for x in range(-PAD, MW + PAD)] for r in
         [names[min(max(y, 0), MH - 1)] for y in range(-PAD, MH + PAD)]]
GH, GW = MH + 2 * PAD, MW + 2 * PAD
H, W = GH * T, GW * T
rng = np.random.default_rng(7)


def noise(wavelength_tiles, seed):
    """Smooth value noise in -1..1 with the given wavelength."""
    r = np.random.default_rng(seed)
    px = max(2, int(wavelength_tiles * T))
    gh, gw = -(-H // px) + 3, -(-W // px) + 3
    g = Image.fromarray(r.random((gh, gw)).astype(np.float32), 'F')
    big = np.asarray(g.resize((gw * px, gh * px), Image.BICUBIC))[px:px + H, px:px + W]
    return big * 2 - 1


def blur(a, sigma_px):
    if sigma_px < .3:
        return a
    r = int(sigma_px * 3) + 1
    k = np.exp(-.5 * (np.arange(-r, r + 1) / sigma_px) ** 2)
    k /= k.sum()
    for axis in (0, 1):
        p = np.pad(a, [(r, r) if i == axis else (0, 0) for i in range(2)], mode='edge')
        a = sum(k[i] * np.take(p, np.arange(i, i + a.shape[axis]), axis=axis) for i in range(2 * r + 1))
    return a


R = 16  # mask pixels per tile


def field(mask, sigma, keep=0.):
    """A tile mask, blurred. `keep` adds weight to tiles with unlike neighbours, so that a lone tile or the tip
    of a peninsula keeps about its own size instead of shrinking away under the blur."""
    m = mask.astype(np.float32)
    if keep:
        p = np.pad(mask, 1, mode='edge')
        unlike = sum((p[1 + dy:p.shape[0] - 1 + dy, 1 + dx:p.shape[1] - 1 + dx] != mask)
                     for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)))
        m = m * (1 + keep * unlike)
    return blur(np.kron(m, np.ones((R, R), np.float32)), sigma * R)


def sample(f, u, v):
    """Bilinear sample of a mask field at tile coordinates."""
    x = np.clip(u * R - .5, 0, f.shape[1] - 1.001)
    y = np.clip(v * R - .5, 0, f.shape[0] - 1.001)
    x0, y0 = x.astype(int), y.astype(int)
    fx, fy = x - x0, y - y0
    return (f[y0, x0] * (1 - fx) + f[y0, x0 + 1] * fx) * (1 - fy) + (f[y0 + 1, x0] * (1 - fx) + f[y0 + 1, x0 + 1] * fx) * fy


def tex(name, tiles=6):
    """A seamless texture tiled over the picture, `tiles` tiles to one repeat."""
    px = tiles * T
    t = np.asarray(Image.open(LAY / f'{name}.png').convert('RGB').resize((px, px), Image.LANCZOS), np.float32) / 255
    return np.tile(t, (H // px + 1, W // px + 1, 1))[:H, :W]


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


vv, uu = np.mgrid[0:H, 0:W].astype(np.float32)
uu, vv = (uu + .5) / T, (vv + .5) / T
# Where each pixel looks up the terrain: a slow wander plus a fine wobble.
du = A1 * noise(1.9, 1) + A2 * noise(.42, 2)
dv = A1 * noise(1.9, 3) + A2 * noise(.42, 4)
u2, v2 = uu + du, vv + dv

grid = np.array(names)
# --- land: the strongest terrain wins, with a narrow blend made ragged by fine noise -------------------------------
scores = []
for i, t in enumerate(LAND):
    s = sample(field(grid == t, LS, KEEP), uu + LW * du, vv + LW * dv)
    # Break-up: clumps a third of a tile across and tufts a tenth across, so the join is a scatter, not a line.
    n = .55 * noise(.34, 40 + i) + .3 * noise(.12, 20 + i) + .15 * noise(.05, 60 + i)
    scores.append(s + PN * n * (s > .02))
scores = np.stack(scores)
wts = np.clip(scores - (scores.max(0) - EDGE), 0, None) ** 1.5
wts /= wts.sum(0) + 1e-9
img = np.zeros((H, W, 3), np.float32)
for i, t in enumerate(LAND):
    if wts[i].max() > 0:
        img += wts[i][..., None] * tex(t)

# --- coast ---------------------------------------------------------------------------------------------------------
is_land = np.isin(grid, LAND)
lf, wf = sample(field(is_land, SIGMA, KEEP), u2, v2), sample(field(~is_land, SIGMA, KEEP), u2, v2)
land = lf / (lf + wf + 1e-6)                                 # the shoreline is where this crosses .5
near = sample(field(is_land, .75), uu, vv)                  # a wide glow of "land nearby", for shallows
cold = sample(field(np.isin(grid, ['arctic', 'tundra']), .6), uu, vv)
deep = sample(field(grid == 'highSeas', .8), uu, vv)

water = tex('ocean', 8)
water = water * (1 - .75 * smooth(.25, .8, deep)[..., None]) + tex('highSeas', 8) * (.75 * smooth(.25, .8, deep)[..., None])
shallow = smooth(.03, .5, near + .04 * noise(.9, 9))[..., None]
turq = np.array([.24, .66, .72], np.float32) * (.75 + .5 * tex('lake', 8).mean(-1, keepdims=True))
water = water * (1 - .8 * shallow) + turq * (.8 * shallow)
# Surf: a bright line on the shore and a broken one further out.
surf = smooth(.38, .49, land) * (1 - smooth(.49, .5, land))
foam2 = smooth(.2, .27, land) * (1 - smooth(.27, .33, land)) * smooth(-.1, .5, noise(.7, 11))
water = water + (1 - water) * (.85 * surf + .35 * foam2)[..., None]

# Beach: sand on the land side, with a soft ragged inner edge; grey shingle on cold coasts.
rag = .035 * noise(.16, 12) + .03 * noise(.6, 13)
beach = (1 - smooth(.57 + rag, .76 + rag, land))[..., None]
sand = tex('desert') * np.array([1.02, .98, .9], np.float32)
shingle = sand.mean(-1, keepdims=True) * np.array([.78, .8, .82], np.float32)
c = smooth(.2, .6, cold)[..., None]
sand = sand * (1 - c) + shingle * c
wet = (1 - smooth(.5, .545, land))[..., None]
sand = sand * (1 - .22 * wet)
img = img * (1 - beach) + sand * beach

shore = smooth(.495, .505, land)[..., None]
img = water * (1 - shore) + img * shore

img = img[PAD * T:(PAD + MH) * T, PAD * T:(PAD + MW) * T]
if opt.get('grid') == '1':
    img = img.copy()
    img[::T] = img[::T] * .72
    img[:, ::T] = img[:, ::T] * .72
Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(out)
print(out, img.shape[1], img.shape[0])
