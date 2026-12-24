"""Drawing caption text."""
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont

from pipeline.timeline import ScriptError

FONT = Path(__file__).resolve().parent.parent / "assets/fonts/Montserrat-Bold.otf"
# Text height and top/bottom margin, as a share of the frame's shorter side.
TEXT_SIZE = {"small": 0.05, "default": 0.075, "big": 0.12}
MARGIN_Y = 0.07
# Left/right margin, as a share of the width; text wraps to what is left.
MARGIN_X = 0.05

_measure = ImageDraw.Draw(Image.new("L", (1, 1)))


@dataclass(frozen=True)
class Sprite:
    image: Image.Image
    x: int
    y: int


@cache
def _font(size):
    return ImageFont.truetype(str(FONT), size)


def _outline(color):
    """Black, unless the text is so dark that it would blend in."""
    brightness = ImageColor.getcolor(color, "L")
    return "white" if brightness < 60 else "black"


def _check_characters(text):
    font = _font(40)
    missing = bytes(font.getmask("\uffff"))
    for character in text:
        if not character.isspace() and bytes(font.getmask(character)) == missing:
            raise ScriptError(f"the caption font has no character {character}")


def _wrap(text, fits):
    lines = []
    for word in text.split():
        if lines and fits(f"{lines[-1]} {word}"):
            lines[-1] += f" {word}"
        else:
            lines.append(word)
    return lines


def _balanced_wrap(text, font, width):
    """Wraps to the fewest lines, then evens out their lengths."""
    lines = _wrap(text, lambda line: font.getlength(line) <= width)
    low, high = width // len(lines) // 2, width
    while high - low > 4:
        middle = (low + high) // 2
        attempt = _wrap(text, lambda line: font.getlength(line) <= middle)
        if len(attempt) <= len(lines):
            high = middle
        else:
            low = middle
    return _wrap(text, lambda line: font.getlength(line) <= high)


def layout(caption, width, height):
    """Draws a caption and works out where it rests in the frame."""
    _check_characters(caption.text)
    margin_x = round(width * MARGIN_X)
    margin_y = round(min(width, height) * MARGIN_Y)
    room_x, room_y = width - 2 * margin_x, height - 2 * margin_y
    size = round(min(width, height) * TEXT_SIZE[caption.size])
    while True:
        font, stroke = _font(size), max(1, round(size * 0.09))
        text = "\n".join(_balanced_wrap(caption.text, font, room_x - 2 * stroke))
        style = dict(font=font, stroke_width=stroke, spacing=size * 0.15,
                     align=caption.horizontal)
        left, top, right, bottom = _measure.multiline_textbbox((0, 0), text, **style)
        left, top = int(left) - 1, int(top) - 1
        w, h = int(right) + 1 - left, int(bottom) + 1 - top
        if w <= room_x and h <= room_y:
            break
        size = int(size * 0.92)
        if size < 6:
            raise ScriptError("the caption is too long to fit in the frame")
    image = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(image).multiline_text((-left, -top), text, fill=caption.color,
                                         stroke_fill=_outline(caption.color),
                                         **style)
    x = {"left": margin_x, "center": (width - w) // 2,
         "right": width - margin_x - w}[caption.horizontal]
    y = {"top": margin_y, "center": (height - h) // 2,
         "bottom": height - margin_y - h}[caption.vertical]
    return Sprite(image, x, y)
