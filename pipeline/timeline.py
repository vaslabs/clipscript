"""Reading the time-range text files."""
import re
from dataclasses import dataclass, replace
from pathlib import Path

from pipeline.fonts import DEFAULT_FONT

# The last frame's length makes a video's reported duration slightly fuzzy.
END_TOLERANCE = 0.05

_TIME = r"(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)"
_RANGE = re.compile(rf"\[\s*{_TIME}\s*-\s*{_TIME}\s*\]")
_CAPTION = re.compile(r'(\[[^\]]*\])\s*->\s*(?:([^"]*?)\s*->\s*)?"(.*)"'
                      r'(?:\s*->\s*\[([^\]"]*)\])?')
_SETTING = re.compile(r"(\w+)\s*:\s*([^\s,]+)[\s,]*")
_HEX_COLOR = re.compile(r"#(?:[0-9a-f]{3}|[0-9a-f]{6})")

ANIMATIONS = ("fade-in", "slide-up", "slide-down", "slide-left", "slide-right",
              "pop", "bounce", "typewriter", "none")
VERTICAL = ("bottom", "top", "center")
HORIZONTAL = ("center", "left", "right")
SIZES = ("small", "default", "big")
DEFAULT_COLOR = "#ffffff"


class ScriptError(Exception):
    """A mistake the user can fix; shown without a traceback."""


@dataclass(frozen=True)
class Range:
    start: float
    end: float
    line: int


@dataclass(frozen=True)
class Caption(Range):
    text: str
    animation: str
    vertical: str
    horizontal: str
    color: str = DEFAULT_COLOR
    size: str = "default"
    font: str | Path = DEFAULT_FONT  # a name in FONTS, or someone's own file


def _seconds(hours, minutes, seconds):
    if float(seconds) >= 60 or (hours is not None and int(minutes) >= 60):
        raise ScriptError("minutes and seconds must be below 60")
    return int(hours or 0) * 3600 + int(minutes) * 60 + float(seconds)


def format_time(seconds):
    minutes, rest = divmod(round(seconds, 2), 60)
    return f"{int(minutes):02d}:{rest:05.2f}"


def show_time(seconds):
    """Like format_time, without zeros that say nothing."""
    minutes, rest = divmod(round(seconds, 2), 60)
    return f"{int(minutes):02d}:{rest:05.2f}".rstrip("0").rstrip(".")


def parse_time(text):
    match = re.fullmatch(_TIME, text.strip())
    if not match:
        raise ScriptError(f"expected a time like 00:02.5, got: {text.strip()}")
    return _seconds(*match.groups())


def parse_range(text):
    match = _RANGE.fullmatch(text.strip())
    if not match:
        raise ScriptError(
            f"expected a time range like [00:02-00:05], got: {text.strip()}")
    start, end = _seconds(*match.groups()[:3]), _seconds(*match.groups()[3:])
    if end <= start:
        raise ScriptError(f"the end must be after the start: {text.strip()}")
    return start, end


def _parse_options(options):
    words = options.lower().split()
    animation, vertical, horizontal = "pop", "bottom", "center"
    if words and words[0] not in VERTICAL + HORIZONTAL:
        animation = words.pop(0)
        if animation not in ANIMATIONS:
            raise ScriptError(f"unknown animation {animation}; "
                              f"choose from {', '.join(ANIMATIONS)}")
    if words:
        if (len(words) != 2 or words[0] not in VERTICAL
                or words[1] not in HORIZONTAL):
            raise ScriptError(
                f"unknown position {' '.join(words)}; use bottom, top or center, "
                "then center, left or right, for example: bottom center")
        vertical, horizontal = words
    return animation, vertical, horizontal


def parse_color(value):
    if value == "default":
        return DEFAULT_COLOR
    if not _HEX_COLOR.fullmatch(value):
        raise ScriptError(f"unknown color {value}; use default or a hex color "
                          "such as #ff8800")
    if len(value) == 4:
        value = "#" + "".join(digit * 2 for digit in value[1:])
    return value


def _parse_size(value):
    if value not in SIZES:
        raise ScriptError(f"unknown size {value}; choose from {', '.join(SIZES)}")
    return value


_SETTINGS = {"color": parse_color, "size": _parse_size}


def _parse_style(style):
    """Reads what is inside [color: #ff8800 size: big]."""
    settings, rest = {}, style.strip().lower()
    while match := _SETTING.match(rest):
        name, value = match.groups()
        if name not in _SETTINGS:
            raise ScriptError(f"unknown setting {name}; use color or size")
        if name in settings:
            raise ScriptError(f"{name} is given twice")
        settings[name] = _SETTINGS[name](value)
        rest = rest[match.end():]
    if rest or not settings:
        raise ScriptError(f"expected something like [color: #ff8800 size: big], "
                          f"got: [{style}]")
    return settings


def _parse_caption(text, line):
    match = _CAPTION.fullmatch(text.strip())
    if not match:
        raise ScriptError('expected [00:02-00:05] -> "text" or '
                          '[00:02-00:05] -> fade-in bottom center -> "text"')
    time_range, options, words, style = match.groups()
    start, end = parse_range(time_range)
    if not words.strip():
        raise ScriptError("the caption text is empty")
    return Caption(start, end, line, words.strip(), *_parse_options(options or ""),
                   **({} if style is None else _parse_style(style)))


def _parse_lines(path, parse):
    """Calls parse(text, line_number) for each line that isn't blank or a comment."""
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as error:
        raise ScriptError(f"cannot read {path}: {error}") from error
    items = []
    for number, line in enumerate(lines, 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        try:
            items.append(parse(line, number))
        except ScriptError as error:
            raise ScriptError(f"{path}:{number}: {error}") from None
    if not items:
        raise ScriptError(f"{path}: no time ranges found")
    return items


def parse_cuts(path):
    return _parse_lines(path, lambda text, line: Range(*parse_range(text), line))


def parse_captions(path):
    return _parse_lines(path, _parse_caption)


def parse_clip(path):
    """Reads cuts with their captions listed below them.

    All times in the file are from the recording. Returns the cuts, and the
    captions with their times moved to where they land once the cuts are joined.
    """
    cuts, captions = [], []

    def parse(text, line):
        if "->" not in text and '"' not in text:
            cuts.append(Range(*parse_range(text), line))
            return
        caption = _parse_caption(text, line)
        if not cuts:
            raise ScriptError("this caption comes before any cut; put it below "
                              "the cut it belongs to")
        cut = cuts[-1]
        if caption.start < cut.start or caption.end > cut.end:
            raise ScriptError(
                "the caption must be inside the cut above it, "
                f"{format_time(cut.start)}-{format_time(cut.end)} in the recording")
        shift = sum(c.end - c.start for c in cuts[:-1]) - cut.start
        captions.append(replace(caption, start=round(caption.start + shift, 6),
                                end=round(caption.end + shift, 6)))

    _parse_lines(path, parse)
    return cuts, captions


def check_within(ranges, duration, path):
    for item in ranges:
        if item.end > duration + END_TOLERANCE:
            raise ScriptError(
                f"{path}:{item.line}: ends at {format_time(item.end)}, but the "
                f"video is only {format_time(duration)} long")
