"""Prints, as JSON, what the real layout() and state() make of the cases on standard input.

Every measurement that layout() asks for is listed too, so that the browser's version can be
run on exactly the same ones.
"""
import json
import sys
from types import SimpleNamespace

from advanced.video import margins_y
from pipeline import render
from pipeline.animate import state
from pipeline.timeline import Caption, ScriptError


class Recording:
    """A font that remembers what it was asked."""

    def __init__(self, font, size, measured):
        self.font, self.size, self.measured = font, size, measured

    def getlength(self, text):
        length = self.font.getlength(text)
        if not given["record"]:
            return length
        left, top, right, bottom = self.font.getbbox(text, anchor="ls")
        self.measured[f"{self.size} {text}"] = [length, left, top, right, bottom]
        return length

    def __getattr__(self, name):
        return getattr(self.font, name)


plain_font, plain_measure = render._font, render._measure
sizes = []


def lay_out(case):
    measured = {}
    render._font = lambda size, name="montserrat": Recording(plain_font(size, name), size, measured)
    render._measure = SimpleNamespace(textbbox=lambda *args, font, **more:
                                      plain_measure.textbbox(*args, font=font.font, **more))
    render._draw = lambda lines, size, style: sizes.append(size)
    width, height = case["width"], case["height"]
    caption = Caption(0, 1, 0, case["words"], "none", case["vertical"], case["horizontal"],
                      case["color"], case["size"], case.get("font", "montserrat"))
    try:
        margins = margins_y(SimpleNamespace(width=width, height=height))
        sprite = render.layout(caption, width, height, margins)
    except ScriptError as error:
        return {"error": str(error), "measured": measured}
    # The size of the drawing only reaches _draw.
    return {"x": sprite.x, "y": sprite.y, "size": sprite.style["font"].size,
            "stroke": sprite.style["stroke_width"], "outline": sprite.style["stroke_fill"],
            "width": sizes[-1][0], "height": sizes[-1][1],
            "lines": [[line.text, line.x, line.baseline] for line in sprite.lines],
            "measured": measured}


given = json.load(sys.stdin)
layouts = [lay_out(case) for case in given["layouts"]]
states = []
for name, elapsed, duration, characters in given["states"]:
    how = state(name, elapsed, duration, characters)
    states.append([how.alpha, how.dx, how.dy, how.scale, how.reveal])
json.dump({"layouts": layouts, "states": states}, sys.stdout)
