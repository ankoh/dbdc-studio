#!/usr/bin/env python3
"""The placeholder icon of DBDC Studio: a rounded square with a gradient and a white database glyph.

Writes icon_512x512.png (the window icon of the native host) and app_icon.icns (the icon of the macOS bundle) next to
this file, with the standard library only. The .icns holds PNG images (ic07 to ic10), which macOS reads since 10.7.
Replace both with the real artwork once there is one:

    python3 misc/logo/generate_icon.py
"""

import math
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))

TOP = (0x2B, 0x6C, 0xF0)
BOTTOM = (0x12, 0x2E, 0x8A)
WHITE = (0xFF, 0xFF, 0xFF)


def rounded_square_alpha(x, y, size):
    """The coverage of the rounded square of the macOS icon grid at the pixel center (x, y), 0..1"""
    margin = size * 100 / 1024
    radius = size * 185 / 1024
    lo, hi = margin, size - margin
    px, py = x + 0.5, y + 0.5
    cx = min(max(px, lo + radius), hi - radius)
    cy = min(max(py, lo + radius), hi - radius)
    distance = math.hypot(px - cx, py - cy) - radius
    return min(max(0.5 - distance, 0.0), 1.0)


def glyph_alpha(x, y, size):
    """The coverage of the glyph: three stacked discs of a database cylinder, as rings"""
    px, py = (x + 0.5) / size, (y + 0.5) / size
    cx, rx, ry = 0.5, 0.21, 0.07
    coverage = 0.0
    for cy in (0.36, 0.5, 0.64):
        d = math.hypot((px - cx) / rx, (py - cy) / ry)
        ring = 1.0 - min(abs(d - 1.0) * rx * size / 9.0, 1.0)
        coverage = max(coverage, ring)
    # The sides of the cylinder
    for side in (cx - rx, cx + rx):
        if 0.36 <= py <= 0.64:
            coverage = max(coverage, 1.0 - min(abs(px - side) * size / 9.0, 1.0))
    return coverage


def render(size):
    rows = []
    for y in range(size):
        t = y / max(size - 1, 1)
        background = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3))
        row = bytearray([0])
        for x in range(size):
            shape = rounded_square_alpha(x, y, size)
            glyph = glyph_alpha(x, y, size) if shape > 0 else 0.0
            color = tuple(round(background[i] + (WHITE[i] - background[i]) * glyph) for i in range(3))
            row += bytes(color) + bytes([round(255 * shape)])
        rows.append(bytes(row))
    return b"".join(rows)


def png(size):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(render(size), 9)) + chunk(b"IEND", b"")


def icns(images):
    entries = b"".join(kind + struct.pack(">I", len(data) + 8) + data for kind, data in images)
    return b"icns" + struct.pack(">I", len(entries) + 8) + entries


def main():
    sizes = {128: b"ic07", 256: b"ic08", 512: b"ic09", 1024: b"ic10"}
    images = {size: png(size) for size in sizes}
    with open(os.path.join(HERE, "icon_512x512.png"), "wb") as file:
        file.write(images[512])
    with open(os.path.join(HERE, "app_icon.icns"), "wb") as file:
        file.write(icns([(kind, images[size]) for size, kind in sizes.items()]))


if __name__ == "__main__":
    main()
