#!/usr/bin/env python3
"""Render Barner brand icons from the SVG masters.

Usage: python scripts/brand/export.py   (needs: pip install pillow cairosvg)

Inputs : assets/brand/barner-mark.svg        (detailed mark, >= 48 px)
         assets/brand/barner-mark-small.svg  (simplified mark, favicons)
Outputs: apps/web/public/assets/brand/  (favicon.ico, favicon.svg, PNG icons)
         artifacts/brand/concepts/*.png are downscaled for the repository.
"""
from __future__ import annotations

import io
import shutil
from pathlib import Path

import cairosvg
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "brand"
OUT = ROOT / "apps" / "web" / "public" / "assets" / "brand"
CONCEPTS = ROOT / "artifacts" / "brand" / "concepts"


def render(svg: Path, size: int) -> Image.Image:
    png = cairosvg.svg2png(url=str(svg), output_width=size, output_height=size)
    return Image.open(io.BytesIO(png)).convert("RGBA")


def on_background(svg: Path, size: int, scale: float, colour: str) -> Image.Image:
    """Mark centred on a solid square (maskable and Apple touch icons)."""
    canvas = Image.new("RGBA", (size, size), colour)
    inner = round(size * scale)
    mark = render(svg, inner)
    offset = (size - inner) // 2
    canvas.alpha_composite(mark, (offset, offset))
    return canvas.convert("RGB")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    detailed = SRC / "barner-mark.svg"
    small = SRC / "barner-mark-small.svg"

    # Favicons use the simplified mark so the subtitle bars stay visible.
    ico = [render(small, s) for s in (16, 32, 48)]
    ico[-1].save(OUT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)],
                 append_images=ico[:-1])
    shutil.copyfile(small, OUT / "favicon.svg")
    shutil.copyfile(detailed, OUT / "barner-mark.svg")
    render(small, 32).save(OUT / "favicon-32.png", optimize=True)

    for size in (192, 512):
        render(detailed, size).save(OUT / f"icon-{size}.png", optimize=True)
    # Maskable: keep the mark inside the 80 % safe circle.
    on_background(detailed, 512, 0.62, "#FFFFFF").save(
        OUT / "maskable-512.png", optimize=True)
    on_background(detailed, 180, 0.78, "#FFFFFF").save(
        OUT / "apple-touch-icon.png", optimize=True)

    # Keep generated concept images small enough for git.
    for concept in sorted(CONCEPTS.glob("concept-*.png")):
        image = Image.open(concept)
        if image.width > 512:
            image = image.convert("RGB").resize((512, 512), Image.LANCZOS)
            image = image.quantize(colors=64, method=Image.Quantize.MEDIANCUT)
            image.save(concept, optimize=True)

    for path in sorted(OUT.iterdir()):
        print(f"{path.relative_to(ROOT)}  {path.stat().st_size:>7} B")


if __name__ == "__main__":
    main()
