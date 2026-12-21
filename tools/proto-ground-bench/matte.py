"""PROTOTYPE (throwaway): the outline of each hill and peak on the painted sheets, found by a background-removal model.
Run in Docker (rembg is not installed on the host):
  docker run --rm -v $PWD/tools/proto-ground-bench:/w python:3.12-slim sh -c "pip -q install rembg[cpu] pillow; python /w/matte.py /w/art /w/art"
Only the peaks' mattes are used (bake.py): a hill is all ground, and the model does not find it."""
import sys
from pathlib import Path
from PIL import Image
from rembg import remove, new_session
art, out = Path(sys.argv[1]), Path(sys.argv[2])
session = new_session(sys.argv[3] if len(sys.argv) > 3 else 'isnet-general-use')
for sheet in sorted(art.glob('sheet-peaks*-*.png')) + sorted(art.glob('sheet-hills*-*.png')) + sorted(art.glob('sheet-range*-*.png')):
    cols, rows = (1, 3) if 'rangehlong' in sheet.stem else (3, 1) if 'rangevlong' in sheet.stem else (4, 3) if 'hills-' in sheet.stem else (2, 2) if 'rangeh' in sheet.stem else (4, 1) if 'rangev' in sheet.stem else (3, 2)
    im = Image.open(sheet).convert('RGB')
    w, h = im.size
    matte = Image.new('L', im.size, 0)
    cw, ch = w // cols, h // rows
    for n in range(cols * rows):
        box = ((n % cols) * cw, (n // cols) * ch, (n % cols + 1) * cw, (n // cols + 1) * ch)
        m = remove(im.crop(box), session=session, only_mask=True)
        matte.paste(m, box)
    matte.save(out / f'matte-{sheet.stem[6:]}.png')
    print(sheet.stem, flush=True)
