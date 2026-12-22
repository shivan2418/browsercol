"""PROTOTYPE: cut the pieces of a painted sheet off its flat grey background.

Run:  python3 cut.py SHEET COLSxROWS OUTDIR name name ...

The background is whatever grey reaches a cell's border: near-neutral, and no
darker than a ground shadow. So the painted shadow goes too, and the game can
lay one shadow of its own under every unit. A piece keeps its place in its
cell, so pieces cut from one sheet keep their sizes against each other.
"""

import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sheet, grid, out, names = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
cols, rows = (int(n) for n in grid.split("x"))
im = Image.open(sheet).convert("RGB")
cw, ch = im.width // cols, im.height // rows
INSET = 6  # the cell lines

for n, name in enumerate(names):
    x, y = (n % cols) * cw + INSET, (n // cols) * ch + INSET
    cell = im.crop((x, y, x + cw - 2 * INSET, y + ch - 2 * INSET))
    a = np.asarray(cell).astype(int)
    luma = a.mean(axis=2)
    ground = np.median(np.concatenate([luma[0], luma[-1], luma[:, 0], luma[:, -1]]))
    grey = (a.max(axis=2) - a.min(axis=2) < 20) & (luma > 0.52 * ground) & (luma < ground + 14)
    mask = Image.fromarray(np.where(grey, 255, 0).astype(np.uint8)).copy()  # fromarray is read-only
    w, h = mask.size
    for at in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1)]:
        if mask.getpixel(at) == 255:
            ImageDraw.floodfill(mask, at, 128)
    # Pockets of the same flat grey that the piece closes off: between the legs, the masts, the reins.
    flat = (a.max(axis=2) - a.min(axis=2) < 9) & (abs(luma - ground) < 11) & (np.asarray(mask) != 128)
    pockets = Image.fromarray(np.where(flat, 255, 0).astype(np.uint8)).copy()
    gone = np.asarray(mask) == 128
    for py in range(0, h, 3):
        for px in range(0, w, 3):
            if pockets.getpixel((px, py)) == 255:
                ImageDraw.floodfill(pockets, (px, py), 100)
                filled = np.asarray(pockets) == 100
                if filled.sum() > 70:
                    gone = gone | filled
                pockets = Image.fromarray(np.where(filled, 50, np.asarray(pockets)).astype(np.uint8)).copy()
    alpha = Image.fromarray(np.where(gone, 0, 255).astype(np.uint8))
    # Take one pixel off the edge, where the grey still shows through, and soften it.
    alpha = alpha.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    cell.putalpha(alpha)
    cell.save(f"{out}/{name}.png")
    left, top, right, bottom = alpha.getbbox() or (0, 0, 0, 0)
    print(name, right - left, bottom - top)
