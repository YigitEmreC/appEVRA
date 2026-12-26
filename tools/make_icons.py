"""Draws the Evra app's PNG icons (the same design as icons/icon.svg and the website's logo.svg):
a blue rounded square with a white house outline and a dot in it.

Run from the app folder:  python tools/make_icons.py
(also writes the website's apple-touch-icon when ../webEVRA is next to this folder)
"""
from pathlib import Path

from PIL import Image, ImageDraw

BLUE = (61, 91, 169, 255)          # #3d5ba9
WHITE = (255, 255, 255, 255)
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
SITE = ROOT.parent / "webEVRA" / "public" / "assets" / "img"


def draw(size: int, maskable: bool = False, square: bool = False) -> Image.Image:
    scale = 4  # draw large, then shrink for smooth edges
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable or square:
        d.rectangle([0, 0, s, s], fill=BLUE)
    else:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 9 / 32), fill=BLUE)
    k = 0.8 if maskable else 1.0   # maskable: keep the house inside the safe zone
    u = s / 32 * k                 # one design unit (the logo is drawn on 32 x 32)
    off = (s - 32 * u) / 2
    p = lambda x, y: (off + x * u, off + y * u)
    w = 2.2 * u
    pts = [p(8, 15.5), p(16, 9), p(24, 15.5), p(24, 24), p(8, 24), p(8, 15.5)]
    d.line(pts, fill=WHITE, width=round(w), joint="curve")
    for x, y in pts[:-1]:          # round corners, like stroke-linejoin="round"
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=WHITE)
    cx, cy = p(16, 18.6)
    r = 2.3 * u
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    draw(180, square=True).save(OUT / "icon-180.png")  # iOS rounds it itself and dislikes transparency
    for size in (192, 512):
        draw(size).save(OUT / f"icon-{size}.png")
    draw(512, maskable=True).save(OUT / "icon-maskable-512.png")
    if SITE.is_dir():
        draw(180, square=True).save(SITE / "apple-touch-icon.png")
    print("icons written to", OUT)
