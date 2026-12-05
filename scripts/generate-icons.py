#!/usr/bin/env python3
"""App and web icons from the brand art (apps/mobile/assets/brand/justnoted-icon.png:
a white mark on #03BFB5, square). Rerun after changing the art:

    python3 scripts/generate-icons.py        (needs Pillow)

Writes
  apps/mobile/assets/icon.png                     1024 px, opaque: the iOS icon (and Expo's default)
  apps/mobile/assets/android-icon-background.png  1024 px, solid #03BFB5 (adaptive icon, back layer)
  apps/mobile/assets/android-icon-foreground.png  1024 px, the white mark on transparent, inside the safe zone
  apps/mobile/assets/android-icon-monochrome.png  the same mark (Android 13 themed icons use its alpha)
  apps/mobile/assets/splash-icon.png              1024 px, the white mark on transparent (splash on #03BFB5)
  apps/mobile/assets/favicon.png                  48 px (Expo web)
  src/app/favicon.ico                             16/32/48 px
  src/app/icon.png                                512 px (Next adds <link rel="icon">)
  src/app/apple-icon.png                          180 px (Next adds <link rel="apple-touch-icon">)
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "apps/mobile/assets/brand/justnoted-icon.png"
ASSETS = ROOT / "apps/mobile/assets"
WEB = ROOT / "src/app"
AQUA = (3, 191, 181)

# Android adaptive icons: a 108 dp layer, of which launchers show at least the
# central 66 dp circle (61%). The mark's bounding box is scaled so its corners
# sit inside a circle of this share of the layer, leaving a margin.
SAFE_CIRCLE = 0.58


def mark_mask(art: Image.Image) -> Image.Image:
    """The white mark as an alpha mask (anti-aliased edges kept), cropped to it."""
    r = art.convert("RGB").split()[0]
    lo, hi = AQUA[0], 255
    alpha = r.point(lambda v: max(0, min(255, round((v - lo) * 255 / (hi - lo)))))
    box = alpha.point(lambda v: 255 if v > 8 else 0).getbbox()
    return alpha.crop(box)


def mark_on(size: int, mask: Image.Image, circle: float) -> Image.Image:
    """The mark in white on a transparent square, its bbox corners inside `circle` × size."""
    w, h = mask.size
    scale = circle * size / (w * w + h * h) ** 0.5
    mw, mh = round(w * scale), round(h * scale)
    m = mask.resize((mw, mh), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    white = Image.new("RGBA", (mw, mh), (255, 255, 255, 255))
    out.paste(white, ((size - mw) // 2, (size - mh) // 2), m)
    return out


def main() -> None:
    art = Image.open(SRC).convert("RGB")
    mask = mark_mask(art)

    art.resize((1024, 1024), Image.LANCZOS).save(ASSETS / "icon.png", optimize=True)
    Image.new("RGB", (1024, 1024), AQUA).save(ASSETS / "android-icon-background.png", optimize=True)
    fg = mark_on(1024, mask, SAFE_CIRCLE)
    fg.save(ASSETS / "android-icon-foreground.png", optimize=True)
    fg.save(ASSETS / "android-icon-monochrome.png", optimize=True)
    # Android 12+ shows the splash icon in a circle too: the same safe margin.
    mark_on(1024, mask, SAFE_CIRCLE).save(ASSETS / "splash-icon.png", optimize=True)

    art.resize((48, 48), Image.LANCZOS).save(ASSETS / "favicon.png", optimize=True)
    art.resize((256, 256), Image.LANCZOS).save(WEB / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    art.resize((512, 512), Image.LANCZOS).save(WEB / "icon.png", optimize=True)
    art.resize((180, 180), Image.LANCZOS).save(WEB / "apple-icon.png", optimize=True)
    print("icons written")


if __name__ == "__main__":
    main()
