#!/usr/bin/env python3
"""App icons and splash image from the website's brand mark (the favicon:
a white serif "JN" on JustNoted teal), in Newsreader 600 (the site's
redesign typeface, from @fontsource/newsreader).

    python3 scripts/generate-app-icons.py

Writes apps/mobile/assets/: icon.png (1024, no alpha: the iOS App Store
icon and the base for every size), android-icon-foreground.png /
-background.png / -monochrome.png (adaptive icon, 512, mark inside the 66%
safe zone), splash-icon.png (teal mark on transparent; the splash
background colours are in app.json)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "apps/mobile/assets"
FONT = ROOT / "node_modules/@fontsource/newsreader/files/newsreader-latin-600-normal.woff"
TEAL = (3, 191, 181)
WHITE = (255, 255, 255)


def mark(size, text_frac, colour, bg):
    im = Image.new("RGBA" if bg is None else "RGB", (size, size), (0, 0, 0, 0) if bg is None else bg)
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype(str(FONT), int(size * text_frac))
    l, t, r, b = d.textbbox((0, 0), "JN", font=font)
    x = (size - (r - l)) / 2 - l
    y = (size - (b - t)) / 2 - t
    d.text((x, y), "JN", font=font, fill=colour)
    return im


mark(1024, 0.50, WHITE, TEAL).save(OUT / "icon.png")
mark(512, 0.32, WHITE, None).save(OUT / "android-icon-foreground.png")
Image.new("RGB", (512, 512), TEAL).save(OUT / "android-icon-background.png")
mark(512, 0.32, WHITE, None).save(OUT / "android-icon-monochrome.png")
mark(1024, 0.42, TEAL, None).save(OUT / "splash-icon.png")
print("wrote", ", ".join(p.name for p in sorted(OUT.glob("*.png"))))
