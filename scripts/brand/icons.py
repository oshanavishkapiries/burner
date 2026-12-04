#!/usr/bin/env python3
"""Build the self-hosted Material Symbols Rounded subset used by the web app.

Usage: python scripts/brand/icons.py <material-symbols-rounded.woff2>
       (full font from the `material-symbols` npm package; needs fonttools brotli)

Keeps only the ligatures listed in ICONS, pins wght=400 / GRAD=0 / opsz=24 and
keeps the FILL axis so icons can be outlined or filled via
`font-variation-settings: "FILL" 1`.
"""
from __future__ import annotations

import io
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ICONS = sorted({
    # app shell
    "menu", "account_circle", "home", "pending_actions", "folder", "logout",
    "search", "search_off", "add_link", "upload_file", "description",
    "visibility", "visibility_off", "close", "check",
    # files and jobs
    "movie", "subtitles", "movie_edit", "play_circle", "folder_zip",
    "video_file", "download", "frame_inspect", "local_fire_department",
    "folder_open", "delete", "more_vert", "content_copy", "push_pin", "link",
    # kept from the previous subset for compatibility
    "account_circle_filled", "delete_outline", "file_download", "get_app",
    "movie_creation", "remove_red_eye", "save_alt",
})

OUT = Path(__file__).resolve().parents[2] / "apps/web/src/theme/fonts/material-symbols-rounded.woff2"


def ligature_glyphs(font: TTFont) -> dict[str, str]:
    reverse = {glyph: chr(code) for code, glyph in font.getBestCmap().items()}
    found: dict[str, str] = {}
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            table = getattr(table, "ExtSubTable", table)
            for first, ligatures in getattr(table, "ligatures", {}).items():
                for ligature in ligatures:
                    name = reverse.get(first, "") + "".join(
                        reverse.get(c, "\0") for c in ligature.Component)
                    found.setdefault(name, ligature.LigGlyph)
    return found


def main(source: str) -> None:
    font = instancer.instantiateVariableFont(
        TTFont(source, lazy=False), {"wght": 400, "GRAD": 0, "opsz": 24})
    buffer = io.BytesIO()
    font.save(buffer)
    buffer.seek(0)
    font = TTFont(buffer, lazy=False)
    glyphs = ligature_glyphs(font)
    missing = [name for name in ICONS if name not in glyphs]
    if missing:
        sys.exit(f"missing icons: {missing}")
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["liga", "rlig", "calt"]
    options.layout_closure = False
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(
        text="abcdefghijklmnopqrstuvwxyz_0123456789",
        glyphs=[glyphs[name] for name in ICONS])
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(OUT)
    print(f"{OUT}: {len(ICONS)} icons, {OUT.stat().st_size} B")


if __name__ == "__main__":
    main(sys.argv[1])
