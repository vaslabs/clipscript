"""Reads crops from the input, and prints the pixels that each keeps, or null if it is refused."""
import json
import sys
from fractions import Fraction

from advanced.video import Video, crop
from pipeline.timeline import ScriptError

found = []
for case in json.load(sys.stdin):
    whole = Video(case["size"]["width"], case["size"]["height"], Fraction(30), False,
                  start=0, end=1, length=1, made_by=None)
    try:
        part = crop(whole, *(case[key] for key in ("left", "top", "width", "height")))
        found.append([part.made_by.x, part.made_by.y, part.width, part.height])
    except ScriptError:
        found.append(None)
print(json.dumps(found))
