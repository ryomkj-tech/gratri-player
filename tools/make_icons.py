"""Draw the app icons (home screen, manifest, maskable) into icons/.

Usage: python3 tools/make_icons.py <repo-root>
The mark is a "next frame" symbol between two rows of film perforations.
"""
import os
import sys

from PIL import Image, ImageDraw

ROOT = sys.argv[1] if len(sys.argv) > 1 else "."
OUT = os.path.join(ROOT, "icons")
os.makedirs(OUT, exist_ok=True)

TOP = (40, 38, 104)
BOTTOM = (14, 15, 36)
ACCENT = (142, 145, 247)
WHITE = (255, 255, 255)


def draw(size, safe=1.0):
    """Render at 4x and downscale; `safe` shrinks the mark for maskable icons."""
    S = size * 4
    img = Image.new("RGB", (S, S))
    d = ImageDraw.Draw(img)
    for y in range(S):
        t = y / (S - 1)
        d.line([(0, y), (S, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)))

    c = S / 2
    u = S * 0.36 * safe  # half-size of the mark area
    # film perforations above and below
    hole_w, hole_h, gap = u * 0.26, u * 0.17, u * 0.12
    n = 5
    row_w = n * hole_w + (n - 1) * gap
    for row_y in (c - u * 0.98, c + u * 0.98 - hole_h):
        for k in range(n):
            x0 = c - row_w / 2 + k * (hole_w + gap)
            d.rounded_rectangle([x0, row_y, x0 + hole_w, row_y + hole_h], radius=hole_h * 0.3, fill=(210, 212, 245))
    # next-frame symbol: triangle + bar
    tri_h = u * 1.05
    tri_w = u * 0.95
    tx = c - u * 0.62
    d.polygon([(tx, c - tri_h / 2), (tx, c + tri_h / 2), (tx + tri_w, c)], fill=ACCENT)
    bar_w = u * 0.24
    bx = tx + tri_w + u * 0.12
    d.rounded_rectangle([bx, c - tri_h / 2, bx + bar_w, c + tri_h / 2], radius=bar_w * 0.3, fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


draw(512).save(os.path.join(OUT, "icon-512.png"))
draw(192).save(os.path.join(OUT, "icon-192.png"))
draw(180).save(os.path.join(OUT, "apple-touch-icon.png"))
draw(512, safe=0.78).save(os.path.join(OUT, "icon-maskable-512.png"))
print("icons written to", OUT)
