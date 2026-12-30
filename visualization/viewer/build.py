#!/usr/bin/env python3
"""Build the static site: copy an explicit list of source files to dist/.

Only the files named in FILES can reach the published site. Scripts and styles go in a
folder named after their content, so a browser never mixes files of two releases.
"""
import hashlib
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC, DIST = ROOT / "src", ROOT / "dist"
FILES = [
    "style.css",
    "js/main.js",
    "js/format.js",
    "js/data/channels.js",
    "js/data/dataset.js",
    "js/data/errors.js",
    "js/data/load.js",
    "js/data/tiff.js",
    "js/data/trackmate.js",
    "js/view/image-view.js",
    "js/view/sidebar.js",
    "js/view/timeline.js",
]


def build(dist=DIST):
    digest = hashlib.sha256(b"".join((SRC / name).read_bytes() for name in FILES)).hexdigest()[:10]
    assets = f"app-{digest}"
    shutil.rmtree(dist, ignore_errors=True)
    for name in FILES:
        target = dist / assets / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SRC / name, target)
    html = (SRC / "index.html").read_text(encoding="utf-8")
    for name in ("style.css", "js/main.js"):
        if html.count(f'"{name}"') != 1:
            raise SystemExit(f"index.html must reference {name} exactly once")
        html = html.replace(f'"{name}"', f'"{assets}/{name}"')
    (dist / "index.html").write_text(html, encoding="utf-8")
    for path in sorted(p for p in dist.rglob("*") if p.is_file()):
        print(f"{path.stat().st_size:>8}  {path.relative_to(dist)}")


if __name__ == "__main__":
    build()
