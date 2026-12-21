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
# Prairie is the greener and paler of the two yellow grounds, savannah the drier and redder one.
TINT = {'plains': (.35, (1.05, 1.12, 1.1)), 'swamp': (0, (1.0, 1.0, 1.0)),
        'prairie': (.08, (.92, 1.03, 1.12)), 'savannah': (.1, (1.02, .93, .84)),
        # Grassland is the deep, cool green: beside prairie's pale yellow-green it must be told apart at a glance.
        'grassland': (0, (.74, .95, 1.08))}


def tint(name, a):
    if name not in TINT:
        return a
    grey, mul = TINT[name]
    if name == 'swamp':
        # The swamp's pools were painted near black: in the game they read as holes. The darks are lifted.
        a = a ** .62
    if name == 'prairie':
        # Prairie is dry yellow grass all over: its greener patches read as grassland, so they go yellow, a shade darker.
        a = a.copy()
        r, g = a[..., 0], a[..., 1]
        lack = np.clip(g * 1.14 - r, 0, 1)
        a[..., 0] = r + .8 * lack
        a[..., 1] = g - .1 * lack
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


def mainland(alpha, least=700):
    """1 where a ground's edge sheet is part of the ground itself, 0 on the loose tufts painted off its edge: in the
    game those lie round a patch like drops of spilled paint."""
    solid = alpha > .35
    lab = np.zeros(solid.shape, np.int32)
    keep = np.zeros(solid.shape, bool)
    n = 0
    for sy, sx in zip(*np.nonzero(solid)):
        if lab[sy, sx]:
            continue
        n += 1
        stack, piece = [(sy, sx)], []
        lab[sy, sx] = n
        while stack:
            y, x = stack.pop()
            piece.append((y, x))
            for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= ny < lab.shape[0] and 0 <= nx < lab.shape[1] and solid[ny, nx] and not lab[ny, nx]:
                    lab[ny, nx] = n
                    stack.append((ny, nx))
        if len(piece) >= least:
            ys, xs = zip(*piece)
            keep[ys, xs] = True
    grown = Image.fromarray((keep * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1))
    return np.asarray(grown, np.float32) / 255


def save(rgb, alpha, name):
    a = np.dstack([np.clip(rgb, 0, 1), np.clip(alpha, 0, 1)[..., None]]) if alpha is not None else np.clip(rgb, 0, 1)
    Image.fromarray((a * 255 + .5).astype(np.uint8)).save(OUT / name, quality=92, method=6)


OUT.mkdir(parents=True, exist_ok=True)
# Which parts to bake: any of ground, sprites, relief, ranges on the command line; all of them with none given.
# The sheets of hills, mountains and ridges are each baked in a process of their own.
import sys
from multiprocessing import get_context
Pool = get_context('fork').Pool
PARTS = set(sys.argv[1:]) or {'ground', 'sprites', 'relief', 'ranges'}
if 'ground' in PARTS:
    for name in GROUNDS + WATER:
        own = HERE / 'art' / f'tex-{name}.png'
        t = Image.open(own if own.exists() else LAY / f'{name}.png').convert('RGB').resize((TILES * T, TILES * T), Image.LANCZOS)
        save(tint(name, np.asarray(t, np.float32) / 255), None, f'tex-{name}.webp')
    # Water by the shore, and in a lake: the lake texture as clear shallow water, and as fresh water, greener and duller.
    lake = np.asarray(Image.open(OUT / 'tex-lake.webp').convert('RGB'), np.float32) / 255
    save(lake * np.array([.72, 1.02, 1.06], np.float32), None, 'tex-shallows.webp')
    save(lake * np.array([.62, .9, .8], np.float32), None, 'tex-freshwater.webp')
    for name in ['coast'] + GROUNDS[1:]:
        sheet = Image.open(HERE / 'art' / f'edge-{name}.png').resize((G * T, G * T), Image.LANCZOS)
        rgb, a = key(sheet)
        rgb = tint(name, rgb)
        if name != 'coast':
            a = a * mainland(a)
        save(rgb, a, f'edge-{name}.webp')
if 'sprites' in PARTS:
    # The sprites, at twice the size they are drawn at on a 64-pixel tile, so they stay sharp zoomed in.
    # A tree 180 pixels tall stands .44 of a tile; hills, mountains and mesas as render_edges.py's SIZE has them.
    for folder, stems, scale in (('trees', ['oak', 'autumn', 'fir', 'boreal', 'jungle', 'palm', 'scrub', 'swamp'], .44 * T / 180),
                                 ('relief', ['hill'], .52 * T / 200), ('relief', ['mountain'], 1.25 * T / 300), ('relief', ['mesa'], T / 230)):
        for stem in stems:
            for f in sorted((HERE / 'art' / folder).glob(f'{stem}-*.png')):
                im = Image.open(f).convert('RGBA')
                im = im.resize((max(2, round(im.width * scale * 2)), max(2, round(im.height * scale * 2))), Image.LANCZOS)
                im.save(OUT / f'{f.stem}.webp', quality=90, method=6)
# Hills and peaks painted onto a ground's own texture (art/sheet-hills-<ground>.png: the texture at four times its
# size with 12 hills raised out of it, in 4 columns and 3 rows; sheet-peaks-<ground>.png: 6 mountains, 3 by 2): each
# with the ground round it, fading out to nothing, in the ground's own colours.
def relief(sheet):
    ground = sheet.stem.split('-')[-1]
    # A second hill sheet (sheet-hills2-<ground>.png) is laid out and cut as the mountains are: 6 groups of hills, each
    # cut along its own outline.
    cutout = 'peaks' in sheet.stem or 'hills2' in sheet.stem
    cols, rows, stem, solid = (4, 3, 'knoll', .5) if 'hills-' in sheet.stem else (3, 2, 'knoll' if 'hills' in sheet.stem else 'peak', .62)
    p = np.asarray(Image.open(sheet).convert('RGB'), np.float32) / 255
    h, w = p.shape[:2]
    flat = np.concatenate([p[int(h * f):int(h * f) + h // 16].reshape(-1, 3) for f in (.3, .6, .9)]).mean(0)
    own = (np.asarray(Image.open(OUT / f'tex-{ground}.webp').convert('RGB'), np.float32) / 255).mean((0, 1))
    # The sheet's ground is brought to the game's ground colour. Grey rock and snow are not: only what is as
    # coloured as grass takes the change in full, so a mountain keeps its own rock colour.
    sat = (p.max(2) - p.min(2)) / np.maximum(p.max(2), 1e-3)
    grassy = np.clip((sat - .12) / .25, 0, 1)[..., None] if cutout else 1
    if cutout:
        # A cut-out's ground (the skirt of grass or sand at its foot) takes the game ground's own colour, lighter or
        # darker as the painting is. Its ground is what has the hue of the sheet's flat ground, measured away from
        # the things on it; rock and snow have another hue and keep their colour. Brought over by a ratio alone, a
        # lusher skirt stayed brighter than the ground it stands on, as a halo.
        away = np.asarray(Image.open(HERE / 'art' / f'matte-{sheet.stem[6:]}.png').convert('L').resize((w, h))) < 10
        flat = p[away].mean(0)
        hue = p / np.maximum(p.sum(2, keepdims=True), 1e-3)
        like = np.clip(1 - (np.abs(hue - flat / flat.sum()).sum(2, keepdims=True) - .04) / .07, 0, 1)
        lum = p.mean(2, keepdims=True) / float(flat.mean())
        p = np.clip(p * (1 - like) + own * np.clip(lum, .6, 1.08) * like, 0, 1)
    else:
        p = np.clip(p * (own / flat), 0, 1)
    cw, ch = w // cols, h // rows
    # Where each hill is: the middle of what is darker or lighter than the flat ground in its cell.
    grey = p.mean(2)
    rough = np.abs(np.asarray(Image.fromarray((grey * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(12)), np.float32) / 255 - grey.mean())
    yy, xx = np.mgrid[0:ch, 0:cw]
    padded = np.pad(p, ((ch // 2, ch // 2), (cw // 2, cw // 2), (0, 0)), mode='reflect')
    matte = np.asarray(Image.open(HERE / 'art' / f'matte-{sheet.stem[6:]}.png').convert('L')) if cutout else None
    for n in range(cols * rows):
        x0, y0 = (n % cols) * cw, (n // cols) * ch
        rx, ry = int(cw * .5), int(ch * .5)
        if matte is not None:
            # A peak is in the middle of its picture from side to side, its foot at a set height: the game stands it
            # by that. Where it is comes from its outline.
            on = matte[y0:y0 + ch, x0:x0 + cw] > 28
            # A hill whose outline was not found, or was found with half the ground round it, is left out.
            if 'hills2' in sheet.stem and not .12 < on.mean() < .45:
                (OUT / f'knoll{ground}-{n + 12}.webp').unlink(missing_ok=True)
                continue
            # Stray bits of outline away from the thing itself do not count: only columns and rows well filled do.
            xs, ys = np.nonzero(on.sum(0) > .15 * on.sum(0).max())[0], np.nonzero(on.sum(1) > .15 * on.sum(1).max())[0]
            # Every picture holds its thing at the same size, .84 of the picture across or .68 of it high, whichever
            # it reaches first: the game fits a picture to its tile by those numbers, so nothing leaves its tile
            # however big the painter made it.
            k = max((xs[-1] - xs[0]) / (.84 * 2 * rx), (ys[-1] - ys[0]) / (.68 * 2 * ry))
            hx, hy = int(rx * k), int(ry * k)
            cx, cy = x0 + int((xs[0] + xs[-1]) / 2), y0 + int(ys[-1] - .48 * hy)
        else:
            # A hill is in the middle of its picture: the middle of what stands out most from the flat ground.
            m = rough[y0:y0 + ch, x0:x0 + cw]
            m = np.clip(m - .4 * m.max(), 0, None)
            cx, cy = int(x0 + (m * xx).sum() / m.sum()), int(y0 + (m * yy).sum() / m.sum())
        # The box may reach over the sheet's edge, where the ground is carried on, mirrored.
        if matte is None:
            hx, hy = rx, ry
        box = (cx - hx, cy - hy, cx + hx, cy + hy)
        cut = padded[cy + ry - hy:cy + ry + hy, cx + rx - hx:cx + rx + hx]
        if (hx, hy) != (rx, ry):
            cut = np.asarray(Image.fromarray((cut * 255 + .5).astype(np.uint8)).resize((2 * rx, 2 * ry), Image.LANCZOS), np.float32) / 255
        v, u = np.mgrid[0:2 * ry, 0:2 * rx]
        if not cutout:
            # A hill's patch of ground is no wider than the hill, and lower than it is wide, so that it stays inside
            # the hill's own tile and does not show against a neighbour of another ground.
            r = np.hypot((u - rx) / (rx * .72), (v - ry) / (ry * .58))
            alpha = 1 - np.clip((r - .68) / .32, 0, 1)
        else:
            r = np.hypot((u - rx) / rx, (v - ry) / ry)
            alpha = 1 - np.clip((r - solid) / .3, 0, 1)
        alpha = alpha * alpha * (3 - 2 * alpha)
        # A peak brings no patch of its own ground with it: it is cut along its own outline, which a model that tells
        # a thing from its background has found (matte.py, art/matte-peaks-<ground>.png). A hill is all ground, and
        # keeps the round patch.
        if cutout:
            unlike = np.asarray(Image.open(HERE / 'art' / f'matte-{sheet.stem[6:]}.png').convert('L').crop(box).resize((2 * rx, 2 * ry))) > 28
        else:
            unlike = np.ones(cut.shape[:2], bool)
        # Its biggest piece, found on a quarter-size copy.
        small = np.asarray(Image.fromarray((unlike * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(17)).filter(ImageFilter.MinFilter(13)))[::4, ::4] > 0
        lab = np.zeros(small.shape, np.int32)
        best, count = 0, 0
        for sy, sx in zip(*np.nonzero(small)):
            if lab[sy, sx]:
                continue
            count += 1
            stack, size = [(sy, sx)], 0
            lab[sy, sx] = count
            while stack:
                y_, x_ = stack.pop()
                size += 1
                for ny, nx in ((y_ + 1, x_), (y_ - 1, x_), (y_, x_ + 1), (y_, x_ - 1)):
                    if 0 <= ny < lab.shape[0] and 0 <= nx < lab.shape[1] and small[ny, nx] and not lab[ny, nx]:
                        lab[ny, nx] = count
                        stack.append((ny, nx))
            if size > best:
                best, piece = size, count
        body = Image.fromarray(((lab == piece) * 255).astype(np.uint8)).resize((2 * rx, 2 * ry), Image.BILINEAR)
        body = body.filter(ImageFilter.GaussianBlur(7))
        alpha = np.minimum(alpha, np.clip(np.asarray(body, np.float32) / 255 * 1.6 - .1, 0, 1))
        im = Image.fromarray((np.dstack([cut, alpha]) * 255 + .5).astype(np.uint8), 'RGBA')
        im.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(OUT / f"{stem}{ground}-{n + (6 if 'peaks2' in sheet.stem else 12 if 'peaks3' in sheet.stem or 'hills2' in sheet.stem else 0)}.webp", quality=92, method=6)
if 'relief' in PARTS:
    with Pool() as pool:
        pool.map(relief, sorted((HERE / 'art').glob('sheet-hills*-*.png')) + sorted((HERE / 'art').glob('sheet-peaks*-*.png')))
# Mountain ranges two tiles long (art/sheet-rangeh2-<ground>.png: 4 ridges that run left to right, 2 by 2;
# sheet-rangev2-<ground>.png: 4 that run top to bottom, side by side), each cut along its own outline. A tile is 128
# across in these pictures. A ridge is as long as its two tiles and no thicker than one: it is scaled to whichever it
# reaches first, and stands with its foot 8 above the picture's bottom, in the middle from side to side.
# The ridges were painted on prairie. Each grassy ground gets them too, their skirt of grass in its own colour.
RANGE_GROUNDS = ['prairie', 'grassland', 'plains', 'savannah', 'tundra']
def ridges(job):
    sheet, ground = job
    along = 'rangeh' in sheet.stem
    # The long sheets (sheet-rangehlong-, sheet-rangevlong-) hold three ranges, 4, 5 and 6 tiles long.
    long = 'long' in sheet.stem
    cols, rows = ((1, 3) if along else (3, 1)) if long else (2, 2) if along else (4, 1)
    p = np.asarray(Image.open(sheet).convert('RGB'), np.float32) / 255
    matte = Image.open(HERE / 'art' / f'matte-{sheet.stem[6:]}.png').convert('L')
    m = np.asarray(matte)
    own = (np.asarray(Image.open(OUT / f'tex-{ground}.webp').convert('RGB'), np.float32) / 255).mean((0, 1))
    # What has the hue of the sheet's flat ground takes the game ground's colour; the rock keeps its own.
    flat = p[m < 8].mean(0)
    hue = p / np.maximum(p.sum(2, keepdims=True), 1e-3)
    like = np.clip(1 - (np.abs(hue - flat / flat.sum()).sum(2, keepdims=True) - .04) / .07, 0, 1)
    lum = p.mean(2, keepdims=True) / float(flat.mean())
    p = np.clip(p * (1 - like) + own * np.clip(lum, .6, 1.08) * like, 0, 1)
    rgb = Image.fromarray((p * 255 + .5).astype(np.uint8))
    cw, ch = p.shape[1] // cols, p.shape[0] // rows
    for n in range(cols * rows):
        tiles = 4 + n if long else 2
        (ow, oh), (mw, mh) = ((tiles * 128 + 24, 160), (tiles * 128 - 6, 122)) if along else ((152, tiles * 128 + 24), (118, tiles * 128 - 6))
        x0, y0 = (n % cols) * cw, (n // cols) * ch
        on = m[y0:y0 + ch, x0:x0 + cw] > 28
        # A ridge that runs down is measured across where it is solid, not at its widest summit or its soft fringe:
        # it is the body of the ridge that has to fill the tile's width.
        xs, ys = np.nonzero(on.sum(0) > (.1 if along else .55) * on.sum(0).max())[0], np.nonzero(on.sum(1) > .1 * on.sum(1).max())[0]
        s = min(mw / (xs[-1] - xs[0]), mh / (ys[-1] - ys[0]))
        # A ridge lower than its tile is drawn taller, and one narrower than its tile wider, by half at the most, so
        # that it fills the tile across its length.
        t = min(mh / (ys[-1] - ys[0]), 1.5 * s)
        s = min(mw / (xs[-1] - xs[0]), 1.5 * t)
        # The part of the sheet that lands on the picture.
        left, top = x0 + (xs[0] + xs[-1]) / 2 - ow / 2 / s, y0 + ys[-1] - (oh - 8) / t
        box = (left, top, left + ow / s, top + oh / t)
        cut = rgb.transform((ow, oh), Image.EXTENT, box, Image.BICUBIC)
        a = matte.transform((ow, oh), Image.EXTENT, box, Image.BICUBIC).filter(ImageFilter.GaussianBlur(1.2))
        # A long range's outline is found fainter inside: it is made solid.
        a = np.clip(np.asarray(a, np.float32) / 255 * (3 if long else 1.5) - (.3 if long else .15), 0, 1)
        # Nothing of a neighbour on the sheet comes along.
        cx0, cx1 = (x0 - left) * s, (x0 + cw - left) * s
        cy0, cy1 = (y0 - top) * t, (y0 + ch - top) * t
        a[:max(0, int(cy0))] = 0; a[int(min(oh, cy1)):] = 0; a[:, :max(0, int(cx0))] = 0; a[:, int(min(ow, cx1)):] = 0
        Image.fromarray(np.dstack([np.asarray(cut), (a * 255 + .5).astype(np.uint8)]), 'RGBA').save(OUT / (f"range{'h' if along else 'v'}{tiles}{ground}-0.webp" if long else f"{sheet.stem[6:].split('-')[0]}{ground}-{n}.webp"), quality=92, method=6)
if 'ranges' in PARTS:
    with Pool() as pool:
        pool.map(ridges, [(f, g) for f in sorted((HERE / 'art').glob('sheet-range*-*.png')) for g in RANGE_GROUNDS])
# The pictures the owner looked through and threw out (2026-12-20): hills that read as hollows, mountains that are wide
# ridges and massifs and not one compact peak, and half the mesas.
DISCARD = """knollprairie-2 knollprairie-3 knollprairie-4 knollprairie-5 knollprairie-6 knollprairie-8 knollprairie-9
knollprairie-10 knollprairie-11 knollsavannah-0 knollsavannah-2 knollsavannah-3 knollsavannah-4 knollsavannah-5
knollsavannah-6 knollsavannah-8 knollsavannah-10 knollplains-3 knollplains-4 knollplains-6 knollplains-7 knollplains-8
knollplains-9 knollplains-10 knollplains-11 knollgrassland-1 knollgrassland-3 knollgrassland-6 knollgrassland-7
knollgrassland-8 knollgrassland-9 knollgrassland-10 knollgrassland-11 knolltundra-1 knolltundra-6 knolltundra-8
knolltundra-9 knolltundra-10 knolldesert-3 knolldesert-5 knolldesert-6 knolldesert-7 knolldesert-8 knolldesert-9
knolldesert-10 knolldesert-11 peakprairie-1 peakprairie-2 peakprairie-3 peakprairie-4 peaksavannah-2 peaksavannah-3
peaksavannah-4 peakplains-1 peakplains-2 peakplains-4 peakgrassland-2 peakgrassland-3 peakgrassland-4 peaktundra-2
peaktundra-3 peaktundra-4 peaktundra-5 mesa-2 mesa-3 mesa-5 mesa-6 mesa-8 mesa-9 mesa-10 mesa-11""".split()
for name in DISCARD:
    (OUT / f'{name}.webp').unlink(missing_ok=True)
# The rivers' water (art/river-strips.png: straight stretches of river): the calm stretch over the deep one, each a
# quarter of the painting's size, 20 pixels of water across, its two ends meeting without a seam, its colour a little
# duller and darker than the sea (render_edges.py).
sp = np.asarray(Image.open(HERE / 'art' / 'river-strips.png').convert('RGB'), np.float32) / 255
SWID = sp.shape[1]
ramp = np.clip(np.minimum(np.arange(SWID), SWID - 1 - np.arange(SWID)) / 120, 0, 1)[None, :, None]
sp = sp * ramp + np.roll(sp, SWID // 2, 1) * (1 - ramp)
sp = (sp * .55 + sp.mean(-1, keepdims=True) * .45) * np.array([.82, .9, .93], np.float32)
rows = np.vstack([sp[cy - 48:cy + 48] for cy in (512, 853)])
Image.fromarray((np.clip(rows, 0, 1) * 255 + .5).astype(np.uint8)).resize((SWID // 4, 48), Image.LANCZOS).save(OUT / 'river-strip.webp', quality=92, method=6)
# The average colour of each ground and of the hills, for a hill to take the colour of the ground it stands on.
import json
means = {n: [round(float(v), 4) for v in (np.asarray(Image.open(OUT / f'tex-{n}.webp').convert('RGB'), np.float32) / 255).mean((0, 1))] for n in GROUNDS}
hills = [np.asarray(Image.open(f).convert('RGBA'), np.float32) / 255 for f in sorted((HERE / 'art' / 'relief').glob('hill-*.png'))]
means['hill'] = [round(float(sum((h[..., c] * h[..., 3]).sum() for h in hills) / sum(h[..., 3].sum() for h in hills)), 4) for c in range(3)]
json.dump(means, open(OUT / 'means.json', 'w'))
print(len(list(OUT.iterdir())), 'files', sum(p.stat().st_size for p in OUT.iterdir()) // 1024, 'KB')
