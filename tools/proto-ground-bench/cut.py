"""PROTOTYPE (throwaway): cut a sheet of separate things painted on magenta into single sprites with alpha.
Usage: python3 cut.py <sheet.png> <stem>   writes art/relief/<stem>-<n>.png, one per thing, largest first."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
p = np.asarray(Image.open(sys.argv[1]).convert('RGB'), np.float32) / 255
x = np.minimum(p[..., 0], p[..., 2]) - p[..., 1]                    # how magenta: ground is below 0
m = np.clip((x + .05) / .6, 0, 1)
alpha = 1 - np.clip((x + .04) / .12, 0, 1)                           # any hint of magenta is background: no pink fringe
rgb = np.clip((p - m[..., None] * np.array([1, 0, 1], np.float32)) / np.maximum(1 - m, .2)[..., None], 0, 1)
rgb -= np.clip(np.minimum(rgb[..., 0], rgb[..., 2]) - rgb[..., 1], 0, 1)[..., None] * np.array([1, 0, 1], np.float32)
# The outermost pixels are the ones the painter mixed with the background: take a couple of pixels off the edge.
core = Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(1))
alpha = np.minimum(alpha, np.asarray(core, np.float32) / 255)
# Things are whatever hangs together once small gaps (scree, tufts) are closed.
solid = np.asarray(Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5))) > 40
lab = np.zeros(solid.shape, np.int32)
n = 0
for sy, sx in zip(*np.nonzero(solid)):
    if lab[sy, sx]:
        continue
    n += 1
    stack = [(sy, sx)]
    lab[sy, sx] = n
    while stack:
        y, x_ = stack.pop()
        for ny, nx in ((y + 1, x_), (y - 1, x_), (y, x_ + 1), (y, x_ - 1)):
            if 0 <= ny < lab.shape[0] and 0 <= nx < lab.shape[1] and solid[ny, nx] and not lab[ny, nx]:
                lab[ny, nx] = n
                stack.append((ny, nx))
out = HERE / 'art' / 'relief'
for old in out.glob(f'{sys.argv[2]}-*.png'):
    old.unlink()
sizes = sorted(((lab == i).sum(), i) for i in range(1, n + 1))[::-1]
k = 0
for size, i in sizes:
    if size < 3000:
        continue
    ys, xs = np.nonzero(lab == i)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    a = alpha[y0:y1, x0:x1] * (lab[y0:y1, x0:x1] == i)
    im = np.dstack([rgb[y0:y1, x0:x1], a])
    Image.fromarray((im * 255 + .5).astype(np.uint8), 'RGBA').save(out / f'{sys.argv[2]}-{k}.png')
    k += 1
print(sys.argv[2], k, 'sprites')
