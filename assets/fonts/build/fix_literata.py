"""Makes Literata Bold from the variable font. See README.md beside this."""
import hashlib
import io
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCE = "b41138c9373112f32abb589cc22e8674b06ed4048b0c513be922bdd26f274440"

source, output = sys.argv[1:]
data = Path(source).read_bytes()
if hashlib.sha256(data).hexdigest() != SOURCE:
    sys.exit(f"{source} is not the file that README.md names")
# Keeping the original's date makes the same file every time.
font = instantiateVariableFont(TTFont(io.BytesIO(data), recalcTimestamp=False),
                               {"wght": 700, "opsz": 32}, updateFontNames=False)
for record in font["name"].names:
    if record.nameID == 5:
        record.string = f"{record}; fixed at Bold for Clipscript"
font.save(output)
