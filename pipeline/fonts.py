"""The fonts for captions, and which characters each of them has."""
import re
import struct
import unicodedata
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from PIL import ImageFont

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


def find(font):
    """A font by its name in FONTS, or by the path of someone's own file."""
    return Font(font.name, str(font.absolute())) if isinstance(font, Path) else FONTS[font]


class FontError(ValueError):
    """Why a font file can't be used."""


MAX_SIZE = 20 * 2 ** 20
# Any real font has fewer, as there are no more characters than that.
_MAX_CODES = 0x110000


def check_file(path):
    """Raises FontError if captions can't use this file.

    `fontProblem` in web/src/render/characterTable.ts says the same about the same files.
    """
    def wrong(reason):
        return FontError(f"{path.name} {reason}")

    try:
        if path.stat().st_size > MAX_SIZE:
            raise wrong("is over 20 MB")
        data = path.read_bytes()
    except OSError:
        raise wrong("can't be read") from None
    if data[:4] in (b"wOFF", b"wOF2"):
        raise wrong("is a web font. Use a .ttf or .otf file")
    if data[:4] == b"ttcf":
        raise wrong("holds several fonts. Use a file with one font")
    try:
        if data[:4] not in (b"\0\1\0\0", b"OTTO", b"true"):
            raise ValueError
        tables = _tables(data)
        # Browsers and Pillow would choose the weight and other settings differently.
        if b"fvar" in tables:
            raise wrong("is a variable font. Use a file with one weight, such as MyFont-Bold.ttf")
        # A browser would show these in their own colors, and Pillow wouldn't.
        if {b"COLR", b"CBDT", b"sbix", b"SVG "} & set(tables) or not {b"glyf", b"CFF "} & set(tables):
            raise wrong("has letters in color or as pictures. Captions need plain outlines")
        if not {b"head", b"hhea", b"hmtx", b"maxp", b"cmap"} <= set(tables) or not characters(path):
            raise ValueError
        load(path, 40).getlength("A")
    except FontError:
        raise
    except (ValueError, KeyError, struct.error, OSError):
        raise wrong("is damaged or isn't a font") from None


def load(path, size):
    """Opens a font for drawing. Pillow's `truetype` would look for an installed font with the
    same file name if it can't open this one.
    """
    return ImageFont.FreeTypeFont(str(path), size)


def _tables(data):
    """Where each table starts, by its name."""
    tables = {}
    for at in range(12, 12 + 16 * struct.unpack_from(">H", data, 4)[0], 16):
        name, _, start, length = struct.unpack_from(">4sIII", data, at)
        if start + length > len(data):
            raise ValueError("a table goes past the end")
        tables[name] = start
    return tables


@cache
def characters(path):
    """The codes of all characters in a font file. Pillow doesn't tell.

    web/src/render/characterTable.ts reads the same tables in the same way.
    """
    data = Path(path).read_bytes()
    start = _tables(data)[b"cmap"]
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
    codes, total = set(), 0
    for i in range(struct.unpack_from(">I", data, start + 12)[0]):
        first, last, glyph = struct.unpack_from(">III", data, start + 16 + 12 * i)
        # Before going through them, as a bad file can claim any number.
        total += max(0, last - first + 1)
        if total > _MAX_CODES:
            raise ValueError("too many characters")
        # Glyph 0 stands for a missing character.
        codes.update(range(first if glyph else first + 1, last + 1))
    return frozenset(codes)


def _format_4(data, start):
    size = struct.unpack_from(">H", data, start + 6)[0]
    ends, starts = start + 14, start + 16 + size
    deltas, offsets = starts + size, starts + 2 * size
    codes, total = set(), 0
    for at in range(0, size, 2):
        last, first, delta, offset = (struct.unpack_from(">H", data, place + at)[0]
                                      for place in (ends, starts, deltas, offsets))
        total += max(0, last - first + 1)
        if total > _MAX_CODES:
            raise ValueError("too many characters")
        # U+FFFF only marks the end, and its offset may lead nowhere.
        for code in range(first, min(last, 0xFFFE) + 1):
            glyph = code
            if offset:
                place = offsets + at + offset + 2 * (code - first)
                glyph = struct.unpack_from(">H", data, place)[0]
                if not glyph:
                    continue
            if (glyph + delta) & 0xFFFF:
                codes.add(code)
    return frozenset(codes)
