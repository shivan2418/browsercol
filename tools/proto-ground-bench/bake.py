"""Make the game's Top-down terrain art (ui/topdown/) from this folder's painted sheets and textures.
Usage: python3 bake.py

For each ground and for the coast: the seamless texture, six tiles square at 64 pixels a tile (tex-<name>.webp), and
its edge sheet as dual-grid cells of 64 pixels (layout.txt), keyed from magenta, in two parts the game draws one
after the other: the painting (edge-<name>.webp), and where the plain texture takes over inside it (fill-<name>.webp,
only its alpha matters). Drawn in that order they give painting x (1 - inner) + texture x inner over what is below.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'ui' / 'topdown'
LAY = Path('/home/emil/freecol-online-worktrees/proto-topdown-style-a/tools/proto-frame2-ground/layers')
T, G, TILES = 64, 10, 6
GROUNDS = ['desert', 'tundra', 'plains', 'prairie', 'savannah', 'grassland', 'marsh', 'swamp', 'arctic']
WATER = ['ocean', 'highSeas', 'lake']
TINT = {'plains': (.35, (1.05, 1.12, 1.1)), 'swamp': (0, (1.1, 1.1, 1.1))}


def tint(name, a):
    if name not in TINT:
        return a
    grey, mul = TINT[name]
    return np.clip((a * (1 - grey) + a.mean(-1, keepdims=True) * grey) * np.array(mul, np.float32), 0, 1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def key(sheet):
    p = np.asarray(sheet.convert('RGB'), np.float32) / 255
    x = np.minimum(p[..., 0], p[..., 2]) - p[..., 1]
    delta = float(np.percentile(-x[x < .3], 10))
    m = np.clip((x + delta) / (1 + delta), 0, 1)
    m = np.clip((m - .04) / .9, 0, 1)
    alpha = 1 - m
    f = np.clip((p - m[..., None] * np.array([1, 0, 1], np.float32)) / np.maximum(alpha, .15)[..., None], 0, 1)
    spill = np.clip(np.minimum(f[..., 0], f[..., 2]) - f[..., 1], 0, 1)[..., None] * np.array([1, 0, 1], np.float32)
    return f - spill, np.minimum(np.clip((alpha - .25) / .6, 0, 1), 1 - smooth(.05, .28, x))


def save(rgb, alpha, name):
    a = np.dstack([np.clip(rgb, 0, 1), np.clip(alpha, 0, 1)[..., None]]) if alpha is not None else np.clip(rgb, 0, 1)
    Image.fromarray((a * 255 + .5).astype(np.uint8)).save(OUT / name, quality=92, method=6)


MIX = .6


def tiled_noise(waves, seed):
    """Smooth noise in -1..1 over the sheet that repeats every tile, `waves` bumps to a tile."""
    g = np.random.default_rng(seed).random((waves, waves)).astype(np.float32)
    g = np.pad(g, 2, mode='wrap')
    big = np.asarray(Image.fromarray(g, 'F').resize(((waves + 4) * T // waves, (waves + 4) * T // waves), Image.BICUBIC))
    o = 2 * T // waves
    one = big[o:o + T, o:o + T] * 2 - 1
    return np.tile(one, (G, G))


OUT.mkdir(parents=True, exist_ok=True)
for name in GROUNDS + WATER:
    own = HERE / 'art' / f'tex-{name}.png'
    t = Image.open(own if own.exists() else LAY / f'{name}.png').convert('RGB').resize((TILES * T, TILES * T), Image.LANCZOS)
    save(tint(name, np.asarray(t, np.float32) / 255), None, f'tex-{name}.webp')
for name in ['coast'] + GROUNDS[1:]:
    sheet = Image.open(HERE / 'art' / f'edge-{name}.png').resize((G * T, G * T), Image.LANCZOS)
    rgb, a = key(sheet)
    rgb = tint(name, rgb)
    blur = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(T * .13)), np.float32) / 255
    inner = np.clip((blur - .72) / .25, 0, 1)
    a = np.maximum(a, inner)
    seep = np.zeros_like(a)
    if name != 'coast':
        # The two grounds mix over a band either side of the edge, in patches: the upper ground's texture seeps out
        # past its edge, and the lower ground shows through its rim (render_edges.py MIX). The patches repeat every
        # tile, so two pieces that meet in the middle of a tile agree there.
        spread = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(T * .2)), np.float32) / 255
        patch = np.clip(1 + .6 * tiled_noise(2, 50) + .3 * tiled_noise(5, 60), 0, 2)
        seep = np.clip(MIX * smooth(.08, .5, spread) * patch * (1 - a), 0, .8)
        thin = MIX * .8 * (1 - smooth(.5, .92, spread)) * (2 - patch) * .5
        a = a * (1 - np.clip(thin, 0, .7))
    fill = seep * (1 - a) + a * inner
    save(rgb, a * (1 - inner) / np.maximum(1 - fill, 1e-3), f'edge-{name}.webp')
    save(np.ones_like(rgb), fill, f'fill-{name}.webp')
print(sorted(p.name for p in OUT.iterdir()), sum(p.stat().st_size for p in OUT.iterdir()) // 1024, 'KB')
