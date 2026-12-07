#!/usr/bin/env python3
"""Write a .webp sibling for every PNG/JPEG under the shell's public assets.

CloudFront serves the .webp in place of the original to browsers that accept it
(see infrastructure/terraform/aws/services/frontend/routes.js), and the release
build fails if a sibling is missing. Requires Pillow with WebP support.
Usage: python3 scripts/assets/webp.py [--check]
"""
import pathlib, sys
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2] / 'projects/shell/public/assets'
MAX_EDGE = 1400

def sources():
    return sorted(p for p in ROOT.rglob('*') if p.suffix.lower() in ('.png', '.jpg', '.jpeg'))

def convert(src: pathlib.Path) -> pathlib.Path:
    out = src.with_suffix('.webp')
    im = Image.open(src)
    alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
    im = im.convert('RGBA' if alpha else 'RGB')
    if max(im.size) > MAX_EDGE:
        im.thumbnail((MAX_EDGE, MAX_EDGE), Image.LANCZOS)
    im.save(out, 'WEBP', quality=90 if alpha else 80, method=6)
    return out

if __name__ == '__main__':
    missing = [s for s in sources() if not s.with_suffix('.webp').exists()]
    if '--check' in sys.argv:
        for s in missing: print('missing', s.relative_to(ROOT).with_suffix('.webp'))
        sys.exit(1 if missing else 0)
    for s in sources():
        out = convert(s)
        print(f'{s.relative_to(ROOT)}: {s.stat().st_size // 1024} KB -> {out.stat().st_size // 1024} KB')
