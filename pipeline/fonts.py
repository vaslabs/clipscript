"""The fonts for captions, and which characters each of them has."""
import re
import struct
import unicodedata
from dataclasses import dataclass
from functools import cache
from pathlib import Path

FOLDER = Path(__file__).resolve().parent.parent / "assets/fonts"
# They only join or break other characters, and nothing is drawn for them.
_INVISIBLE = re.compile("[\u00ad\u200b-\u200f\u2060-\u2064\ufe00-\ufe0f\ufeff]")


@dataclass(frozen=True)
class Font:
    """`scale` is its text height as a share of the usual one."""
    label: str
    file: str
    scale: float = 1

    @property
    def path(self):
        return FOLDER / self.file

    def missing(self, text):
        """The first character that the font's own table lacks, or None."""
        have = characters(self.path)
        # Text drawing puts accents and their letters together where it can.
        for character in _INVISIBLE.sub("", unicodedata.normalize("NFC", text)):
            if not character.isspace() and ord(character) not in have:
                return character
        return None


DEFAULT_FONT = "montserrat"
# By their names in scripts. Studio has the same ones in web/src/model/fonts.ts.
FONTS = {
    DEFAULT_FONT: Font("Montserrat", "Montserrat-Bold.otf"),
    "narrow": Font("Narrow", "FiraSansExtraCondensed-Bold.ttf"),
    "comic": Font("Comic", "ComicRelief-Bold.ttf"),
    "classic": Font("Classic", "Literata-Bold.ttf"),
    "retro": Font("Retro", "PressStart2P-Regular.ttf", 0.7),
}


@cache
def characters(path):
    """The codes of all characters in a font file. Pillow doesn't tell.

    web/src/render/characterTable.ts reads the same tables in the same way.
    """
    data = Path(path).read_bytes()
    tables = {data[at:at + 4]: struct.unpack_from(">I", data, at + 8)[0]
              for at in range(12, 12 + 16 * struct.unpack_from(">H", data, 4)[0], 16)}
    start = tables[b"cmap"]
    found = {}
    for i in range(struct.unpack_from(">H", data, start + 2)[0]):
        platform, encoding, offset = struct.unpack_from(">HHI", data, start + 4 + 8 * i)
        if platform == 0 or (platform == 3 and encoding in (1, 10)):
            found[struct.unpack_from(">H", data, start + offset)[0]] = start + offset
    # Format 12 has all characters, format 4 only those up to U+FFFF.
    if 12 in found:
        return _format_12(data, found[12])
    return _format_4(data, found[4])


def _format_12(data, start):
    codes = set()
    for i in range(struct.unpack_from(">I", data, start + 12)[0]):
        first, last, glyph = struct.unpack_from(">III", data, start + 16 + 12 * i)
        # Glyph 0 stands for a missing character.
        codes.update(range(first if glyph else first + 1, last + 1))
    return frozenset(codes)


def _format_4(data, start):
    size = struct.unpack_from(">H", data, start + 6)[0]
    ends, starts = start + 14, start + 16 + size
    deltas, offsets = starts + size, starts + 2 * size
    codes = set()
    for at in range(0, size, 2):
        last, first, delta, offset = (struct.unpack_from(">H", data, place + at)[0]
                                      for place in (ends, starts, deltas, offsets))
        for code in range(first, last + 1):
            glyph = code
            if offset:
                place = offsets + at + offset + 2 * (code - first)
                glyph = struct.unpack_from(">H", data, place)[0]
                if not glyph:
                    continue
            if (glyph + delta) & 0xFFFF and code != 0xFFFF:
                codes.add(code)
    return frozenset(codes)
