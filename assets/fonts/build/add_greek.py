"""Adds Greek letters to Montserrat Bold. See README.md beside this.

Nothing that Montserrat already has may change, apart from Χ, or finished captions would look different when
they are made again. So the result is compared with the original before it is written.
"""
import argparse
import hashlib
import io
import sys
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import ImageFont

SOURCES = {
    "montserrat": "7869c1657888d7d9ba60fa243a37ffbc6b0eb316b1a93044bb1e07ba6ec169a8",
    "open_sans": "36643644f318a812aab2d2ed3bb98f8cf0872527f835fe9398d95fe6b9adb878",
}
# Modern Greek. The three left out are not characters.
WANTED = [code for code in range(0x384, 0x3CF) if code not in (0x38B, 0x38D, 0x3A2)]
# These look like a letter that Montserrat has: Latin, Cyrillic for ΓΠΦ, or the raised dot.
LOOKALIKES = dict(zip("ΑΒΕΖΗΙΚΜΝΟΡΤΥΧο" "ΓΠΦ" "ΪΫ" "\u0387",
                      "ABEZHIKMNOPTYXo" "ГПФ" "ÏŸ" "\u00b7", strict=True))
# Montserrat's own Χ is a curly mathematical sign that hangs below the line.
REPLACED = {ord("Χ")}
# They move under a capital such as Τ as o does. Accents could touch it, so those letters don't.
ROUND = "αδεσςφω"
GREEK_BIT = 7  # in the list of scripts that a font says it has
SAMPLES = ('GOAL! AVATAR office To "11" 1.5', "Très Ещё гол ÄÖ ľ' ГА", "Ω λ μ π Δ Λ χ",
           "fi fl waffle 90+3")


def read(path, name):
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != SOURCES[name]:
        sys.exit(f"{path} is not the file that README.md names")
    return data


def add_letters(font, other):
    """Adds what is missing. Returns the new glyph of each round letter."""
    have, theirs = font.getBestCmap(), other.getBestCmap()
    shapes, scale = other.getGlyphSet(), font["head"].unitsPerEm / other["head"].unitsPerEm
    top = font["CFF "].cff.topDictIndex[0]
    strings, private = top.CharStrings, top.Private
    order, added, metrics = font.getGlyphOrder()[:], {}, {}
    for code in WANTED:
        if code in have and code not in REPLACED:
            continue
        if twin := LOOKALIKES.get(chr(code)):
            added[code] = have[ord(twin)]
            continue
        shape, name = shapes[theirs[code]], f"greek.{code:04X}"
        width, size = round(shape.width * scale), (scale, 0, 0, scale, 0, 0)
        # With the other font's glyphs, the pen takes letters with accents apart.
        pen = T2CharStringPen(width - private.nominalWidthX, shapes)
        shape.draw(TransformPen(pen, size))
        bounds = BoundsPen(shapes)
        shape.draw(TransformPen(bounds, size))
        strings.charStringsIndex.append(pen.getCharString(private, top.GlobalSubrs))
        strings.charStrings[name] = len(strings.charStringsIndex) - 1
        order.append(name)
        metrics[name] = (width, round(bounds.bounds[0]))
        added[code] = name
    top.charset = order
    font.setGlyphOrder(order)
    font["hmtx"].metrics.update(metrics)
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap.update(added)
    return [added[ord(letter)] for letter in ROUND]


def kern_like_o(font, names):
    o = font.getBestCmap()[ord("o")]
    for lookup in font["GPOS"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            table = getattr(table, "ExtSubTable", table)
            if table.LookupType == 2 and table.Format == 2:
                classes = table.ClassDef2.classDefs
                if o in classes:
                    classes.update(dict.fromkeys(names, classes[o]))


def describe(font, other):
    font["OS/2"].ulUnicodeRange1 |= 1 << GREEK_BIT
    names = font["name"]
    for record in names.names:
        if record.nameID == 0:
            record.string = f"{record}. Greek: {other['name'].getDebugName(0)}"
        elif record.nameID == 5:
            record.string = f"{record}; Greek added for Clipscript"


def outline(glyphs, name):
    pen = RecordingPen()
    glyphs[name].draw(pen)
    return glyphs[name].width, pen.value


def check_unchanged(before, after):
    old, new = TTFont(io.BytesIO(before)), TTFont(io.BytesIO(after))
    cmap = new.getBestCmap()
    if any(cmap.get(code) != name for code, name in old.getBestCmap().items()
           if code not in REPLACED):
        sys.exit("a character of Montserrat has another glyph now")
    old_glyphs, new_glyphs = old.getGlyphSet(), new.getGlyphSet()
    for name in old.getGlyphOrder():
        if outline(old_glyphs, name) != outline(new_glyphs, name):
            sys.exit(f"the glyph {name} of Montserrat changed")
    for size in (27, 54, 81, 130):
        fonts = [ImageFont.truetype(io.BytesIO(data), size) for data in (before, after)]
        for text in SAMPLES:
            looks = [(font.getlength(text), *(bytes(font.getmask(text, stroke_width=stroke))
                                              for stroke in (0, 5))) for font in fonts]
            if looks[0] != looks[1]:
                sys.exit(f"{text} looks different now")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("montserrat", "open_sans", "output"):
        parser.add_argument(name)
    args = parser.parse_args()
    before = read(args.montserrat, "montserrat")
    # Keeping the original's date makes the same file every time.
    font = TTFont(io.BytesIO(before), recalcTimestamp=False)
    other = instantiateVariableFont(TTFont(io.BytesIO(read(args.open_sans, "open_sans"))),
                                    {"wght": 700, "wdth": 100})
    kern_like_o(font, add_letters(font, other))
    describe(font, other)
    made = io.BytesIO()
    font.save(made)
    check_unchanged(before, made.getvalue())
    Path(args.output).write_bytes(made.getvalue())


if __name__ == "__main__":
    main()
