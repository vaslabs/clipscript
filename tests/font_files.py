"""Makes font files that can't be used, from one that can."""
import struct

from pipeline.fonts import FONTS

GOOD = FONTS["comic"].path


def renamed(table, name):
    """The good font with one of its tables called something else."""
    data = bytearray(GOOD.read_bytes())
    for at in range(12, 12 + 16 * struct.unpack_from(">H", data, 4)[0], 16):
        if data[at:at + 4] == table:
            data[at:at + 4] = name
            return bytes(data)
    raise ValueError(table)


def with_characters(table):
    """The good font with another character table, at its end."""
    data = bytearray(renamed(b"cmap", b"cmap"))
    for at in range(12, 12 + 16 * struct.unpack_from(">H", data, 4)[0], 16):
        if data[at:at + 4] == b"cmap":
            struct.pack_into(">II", data, at + 8, len(data), len(table))
    return bytes(data + table)


_START = struct.pack(">HHHHI", 0, 1, 3, 10, 12)
# Each claims far more characters than there are.
HUGE = _START + struct.pack(">HHIII", 12, 0, 28, 0, 1) + struct.pack(">III", 0, 0xFFFFFFFF, 1)
AGAIN = (_START + struct.pack(">HHIII", 12, 0, 16 + 12 * 50_000, 0, 50_000)
         + struct.pack(">III", 0, 0x10FFFF, 1) * 50_000)
_AGAIN_4 = 8000
AGAIN_4 = (struct.pack(">HHHHI", 0, 1, 3, 1, 12)
           + struct.pack(">HHHHHHH", 4, 0, 0, 2 * _AGAIN_4, 0, 0, 0)
           + struct.pack(">H", 0xFFFE) * _AGAIN_4 + bytes(2) + bytes(2 * _AGAIN_4)
           + struct.pack(">H", 1) * _AGAIN_4 + bytes(2 * _AGAIN_4))

# Some font makers write 0xFFFF as the offset of the last segment, which means nothing.
LAST = (struct.pack(">HHHHI", 0, 1, 3, 1, 12) + struct.pack(">HHHHHHH", 4, 32, 0, 4, 0, 0, 0)
        + struct.pack(">HHHHHHHHH", 0x5A, 0xFFFF, 0, 0x41, 0xFFFF, 0, 1, 0, 0xFFFF))
FINE = {"good": GOOD.read_bytes(), "last segment": with_characters(LAST)}


def broken_head():
    """Its tables look right, but FreeType can't open it."""
    data = bytearray(GOOD.read_bytes())
    for at in range(12, 12 + 16 * struct.unpack_from(">H", data, 4)[0], 16):
        name, _, start, length = struct.unpack_from(">4sIII", data, at)
        if name == b"head":
            data[start:start + length] = bytes(length)
    return bytes(data)


DAMAGED = "is damaged or isn't a font"
# What is in the file, and what is said about it after its name.
BAD = {
    "empty": (b"", DAMAGED),
    "text": (b"not a font at all" * 50, DAMAGED),
    "cut short": (GOOD.read_bytes()[:40_000], DAMAGED),
    "no characters": (renamed(b"cmap", b"xxxx"), DAMAGED),
    "no widths": (renamed(b"hmtx", b"xxxx"), DAMAGED),
    "huge": (with_characters(HUGE), DAMAGED),
    "the same again": (with_characters(AGAIN), DAMAGED),
    "the same again, short": (with_characters(AGAIN_4), DAMAGED),
    "variable": (renamed(b"name", b"fvar"), "is a variable font. Use a file with one weight, "
                                            "such as MyFont-Bold.ttf"),
    "web": (b"wOFF" + GOOD.read_bytes()[4:], "is a web font. Use a .ttf or .otf file"),
    "web 2": (b"wOF2" + GOOD.read_bytes()[4:], "is a web font. Use a .ttf or .otf file"),
    "collection": (b"ttcf" + GOOD.read_bytes()[4:],
                   "holds several fonts. Use a file with one font"),
    "color": (renamed(b"name", b"COLR"),
              "has letters in color or as pictures. Captions need plain outlines"),
    "color drawings": (renamed(b"name", b"SVG "),
                       "has letters in color or as pictures. Captions need plain outlines"),
    "pictures": (renamed(b"glyf", b"CBDT"),
                 "has letters in color or as pictures. Captions need plain outlines"),
}
