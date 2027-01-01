"""Drawing caption text."""
import math
import unicodedata
from dataclasses import dataclass, replace
from functools import cache

from PIL import Image, ImageColor, ImageDraw, ImageFont

from pipeline.fonts import DEFAULT_FONT, FONTS, find
from pipeline.timeline import ScriptError

FONT = FONTS[DEFAULT_FONT].path
# Text height and top/bottom margin, as a share of the frame's shorter side.
TEXT_SIZE = {"small": 0.05, "default": 0.075, "big": 0.12}
MARGIN_Y = 0.07
# Distance between lines, as a share of the text height.
LINE_HEIGHT = 1.2
# Left/right margin, as a share of the width; text wraps to what is left.
MARGIN_X = 0.05

# Greek with ancient accents. Without letters for it, text drawing would put them together from
# loose accents, in the wrong places.
ANCIENT_GREEK = range(0x1F00, 0x2000)

_measure = ImageDraw.Draw(Image.new("L", (1, 1)))


@dataclass(frozen=True)
class Line:
    text: str
    x: float
    baseline: float


@dataclass(frozen=True)
class Sprite:
    """Drawn text and the position of its top-left corner when at rest."""
    image: Image.Image
    x: int
    y: int
    lines: tuple[Line, ...]
    style: dict

    def revealed(self, share):
        """The image with only the first `share` of its characters drawn."""
        count = round(share * sum(len(line.text) for line in self.lines))
        shown = []
        for line in self.lines:
            shown.append(replace(line, text=line.text[:count]))
            count = max(0, count - len(line.text))
        return _draw(shown, self.image.size, self.style)


def _draw(lines, size, style):
    image = Image.new("RGBA", size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    for line in lines:
        if line.text:
            draw.text((line.x, line.baseline), line.text, anchor="ls", **style)
    return image


@cache
def _font(size, name=DEFAULT_FONT):
    return ImageFont.truetype(str(find(name).path), size)


def _outline(color):
    """Black, unless the text is so dark that it would blend in."""
    brightness = ImageColor.getcolor(color, "L")
    return "white" if brightness < 60 else "black"


def _check_characters(text, name=DEFAULT_FONT):
    if name != DEFAULT_FONT:
        if missing := find(name).missing(text):
            raise ScriptError(f"the font {find(name).label} has no character {missing}")
        return
    font = _font(40)
    missing = bytes(font.getmask("\uffff"))
    for character in text:
        if not character.isspace() and bytes(font.getmask(character)) == missing:
            raise ScriptError(f"the caption font has no character {character}")
    # Put together, as accents may be written apart, and some modern ones are in there twice.
    for character in unicodedata.normalize("NFC", text):
        if ord(character) in ANCIENT_GREEK:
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


def layout(caption, width, height, margins_y=None):
    """Draws a caption and works out where it rests in the frame.

    `margins_y` replaces the usual top and bottom margins, in pixels.
    """
    _check_characters(caption.text, caption.font)
    margin_x = round(width * MARGIN_X)
    top_margin, bottom_margin = margins_y or (round(min(width, height) * MARGIN_Y),) * 2
    room_x, room_y = width - 2 * margin_x, height - top_margin - bottom_margin
    size = round(min(width, height) * TEXT_SIZE[caption.size] * find(caption.font).scale)
    while True:
        font, stroke = _font(size, caption.font), max(1, round(size * 0.09))
        texts = _balanced_wrap(caption.text, font, room_x - 2 * stroke)
        widths = [font.getlength(text) for text in texts]
        align = {"left": 0, "center": 0.5, "right": 1}[caption.horizontal]
        lines = [Line(text, (max(widths) - used) * align, i * size * LINE_HEIGHT)
                 for i, (text, used) in enumerate(zip(texts, widths))]
        boxes = [_measure.textbbox((line.x, line.baseline), line.text, font=font,
                                   anchor="ls", stroke_width=stroke)
                 for line in lines]
        left = math.floor(min(box[0] for box in boxes)) - 1
        top = math.floor(min(box[1] for box in boxes)) - 1
        w = math.ceil(max(box[2] for box in boxes)) + 1 - left
        h = math.ceil(max(box[3] for box in boxes)) + 1 - top
        if w <= room_x and h <= room_y:
            break
        size = int(size * 0.92)
        if size < 6:
            raise ScriptError("the caption is too long to fit in the frame")
    lines = tuple(Line(line.text, line.x - left, line.baseline - top)
                  for line in lines)
    style = dict(font=font, stroke_width=stroke, fill=caption.color,
                 stroke_fill=_outline(caption.color))
    x = {"left": margin_x, "center": (width - w) // 2,
         "right": width - margin_x - w}[caption.horizontal]
    y = {"top": top_margin, "center": (height - h) // 2,
         "bottom": height - bottom_margin - h}[caption.vertical]
    return Sprite(_draw(lines, (w, h), style), x, y, lines, style)
