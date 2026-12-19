"""PROTOTYPE (throwaway): make a painted texture tile. The border is cross-faded with a copy rolled by half its
size, whose own seam lies in the middle where the original shows. Usage: python3 seamless.py <raw.png> <name>
writes art/tex-<name>.png and art/ref-<name>.png (512 px, the style reference for that ground's edge sheet)."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
a = np.asarray(Image.open(sys.argv[1]).convert('RGB'), np.float32)
n = a.shape[0]
r = np.roll(a, (n // 2, n // 2), (0, 1))
t = np.abs(np.linspace(-1, 1, n))
edge = np.maximum(t[:, None], t[None, :])                  # 0 in the middle, 1 at the border
w = np.clip((edge - .72) / .2, 0, 1)[..., None]
w = w * w * (3 - 2 * w)
out = Image.fromarray((a * (1 - w) + r * w + .5).astype(np.uint8))
out.save(HERE / 'art' / f'tex-{sys.argv[2]}.png')
out.resize((512, 512), Image.LANCZOS).save(HERE / 'art' / f'ref-{sys.argv[2]}.png')
