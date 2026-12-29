"""Prints the ranges of characters the caption font can show, as captions check it.

With --compare, leaves out marks and control characters, whose answer depends on how
Pillow was built. src/script/characters.ts holds the full list.

With --widths, prints how wide each of those is instead, as src/render/widths.ts holds it.
"""
import math
import sys
import unicodedata

from pipeline.render import _check_characters, _font
from pipeline.timeline import ScriptError


def shown(code):
    if 0xD800 <= code < 0xE000:
        return False
    if len(sys.argv) > 1 and unicodedata.category(chr(code))[0] in "MC":
        return False
    try:
        _check_characters(chr(code))
    except ScriptError:
        return False
    return True


ranges = []
for code in filter(shown, range(0x20, 0x20000)):
    if ranges and ranges[-1][1] == code - 1:
        ranges[-1][1] = code
    else:
        ranges.append([code, code])
if "--widths" in sys.argv:
    # Each range is its first character and then, for every character in it, two digits in
    # base 36: 1/500 of the text height, rounded up.
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"

    def width(code):
        steps = math.ceil(_font(1000).getlength(chr(code)) / 2)
        return digits[steps // 36] + digits[steps % 36]

    print(" ".join(f"{first:x}:" + "".join(width(code) for code in range(first, last + 1))
                   for first, last in ranges))
    sys.exit()
print(" ".join(f"{a:x}" if a == b else f"{a:x}-{b:x}" for a, b in ranges))
