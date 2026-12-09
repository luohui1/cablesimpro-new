"""Inspect unmodified CSS-pixel screenshots of Chromium's native PDF viewer."""

import io
import json
import sys

from PIL import Image


def analyze_png(png: bytes) -> dict:
    image = Image.open(io.BytesIO(png)).convert("L")
    width, height = image.size
    pixels = image.load()
    # Keep the native toolbar, thumbnail rail and scrollbar outside the sample.
    x0, x1 = int(width * 0.45), width - 24
    y0, y1 = 64, height - 12
    white = ink = rows = total = 0
    neighbors = ((-3, 0), (3, 0), (0, -3), (0, 3),
                 (-3, -3), (3, -3), (-3, 3), (3, 3))
    for y in range(y0 + 4, y1 - 4, 2):
        line = 0
        for x in range(x0 + 4, x1 - 4, 2):
            total += 1
            if pixels[x, y] > 235:
                white += 1
            elif pixels[x, y] < 150 and sum(
                pixels[x + dx, y + dy] > 235 for dx, dy in neighbors
            ) >= 6:
                ink += 1
                line += 1
        if line >= 2:
            rows += 1
    white_fraction = white / max(total, 1)
    ink_fraction = ink / max(white, 1)
    # Fixed ink counts depend on the viewport and native viewer zoom. Require
    # text-like samples on at least 0.15% of the observed white paper instead.
    # Rows are sampled scanlines, not a claim about semantic text readability.
    return {
        "width": width,
        "height": height,
        "whiteFraction": white_fraction,
        "whiteSamples": white,
        "sampleCount": total,
        "inkPixels": ink,
        "inkFraction": ink_fraction,
        "inkRows": rows,
        "painted": white_fraction >= 0.3 and ink_fraction >= 0.0015 and rows >= 10,
    }


if __name__ == "__main__":
    print(json.dumps(analyze_png(sys.stdin.buffer.read())))
