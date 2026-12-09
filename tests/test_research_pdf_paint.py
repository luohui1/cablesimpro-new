"""Image-level controls for the research walkthrough's native PDF paint check."""

import io
import json
from pathlib import Path
import runpy
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont
import pytest


SCRIPT = Path(__file__).resolve().parents[1] / "frontend/scripts/pdf_paper_paint.py"
analyze_png = runpy.run_path(str(SCRIPT))["analyze_png"]


def png(image):
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def paper(size=(400, 260)):
    image = Image.new("L", size, 255)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, size[0] - 1, 63), fill=48)
    draw.rectangle((0, 64, int(size[0] * 0.4), size[1] - 1), fill=48)
    return image


@pytest.mark.parametrize("size,font_size", [((400, 260), 12), ((800, 520), 24)])
def test_text_on_white_paper_is_recognized_at_different_sizes(size, font_size):
    image = paper(size)
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=font_size)
    for y in (90, 114, 138, 162, 186, 210):
        draw.text((int(size[0] * 0.55), y), "636 A", font=font, fill=32)
    result = analyze_png(png(image))
    assert result["painted"]
    assert result["inkFraction"] == result["inkPixels"] / result["whiteSamples"]
    if size[0] == 400:
        assert result["inkPixels"] < 100, "A small painted page must not need 100 ink samples"


@pytest.mark.parametrize("shade", [48, 255])
def test_empty_gray_viewer_and_white_page_are_rejected(shade):
    result = analyze_png(png(Image.new("L", (839, 385), shade)))
    assert not result["painted"]
    assert result["inkPixels"] == result["inkRows"] == 0


@pytest.mark.parametrize("area", ["toolbar", "thumbnails"])
def test_viewer_chrome_text_cannot_substitute_for_document_text(area):
    image = paper()
    draw = ImageDraw.Draw(image)
    if area == "toolbar":
        draw.rectangle((0, 0, 399, 63), fill=255)
        for y in (4, 20, 36):
            draw.text((220, y), "PDF 1 / 20 100%", fill=0)
    else:
        draw.rectangle((20, 70, 140, 240), fill=255)
        for y in range(80, 230, 16):
            draw.text((24, y), "PDF thumbnail", fill=0)
    result = analyze_png(png(image))
    assert not result["painted"]
    assert result["inkPixels"] == result["inkRows"] == 0


def test_one_line_on_white_paper_is_not_distributed_document_ink():
    image = paper()
    ImageDraw.Draw(image).text((220, 100), "636 A", fill=0)
    result = analyze_png(png(image))
    assert result["inkPixels"] > 0
    assert result["inkRows"] < 10
    assert not result["painted"]


def test_sparse_ink_on_a_large_blank_page_is_rejected():
    image = paper((1600, 1000))
    draw = ImageDraw.Draw(image)
    for y in (90, 114, 138, 162, 186, 210):
        draw.text((880, y), "636 A", font=ImageFont.load_default(size=12), fill=32)
    result = analyze_png(png(image))
    assert result["whiteFraction"] >= 0.3 and result["inkRows"] >= 10
    assert result["inkFraction"] < 0.0015
    assert not result["painted"]


def test_small_white_thumbnail_in_dark_body_is_not_a_paper_surface():
    image = Image.new("L", (400, 260), 48)
    draw = ImageDraw.Draw(image)
    draw.rectangle((220, 90, 270, 230), fill=255)
    for y in range(100, 220, 20):
        draw.text((222, y), "636 A", fill=0)
    result = analyze_png(png(image))
    assert result["inkRows"] >= 10
    assert result["whiteFraction"] < 0.3
    assert not result["painted"]


def test_stdin_cli_returns_the_same_image_measurement():
    content = png(paper())
    result = subprocess.run([sys.executable, str(SCRIPT)], input=content,
                            capture_output=True, check=True)
    assert json.loads(result.stdout) == analyze_png(content)
