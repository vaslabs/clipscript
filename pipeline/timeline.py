"""Reading the time-range text files."""
import re
from dataclasses import dataclass
from pathlib import Path

# The last frame's length makes a video's reported duration slightly fuzzy.
END_TOLERANCE = 0.05

_TIME = r"(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)"
_RANGE = re.compile(rf"\[\s*{_TIME}\s*-\s*{_TIME}\s*\]")


class ScriptError(Exception):
    """A mistake the user can fix; shown without a traceback."""


@dataclass(frozen=True)
class Range:
    start: float
    end: float
    line: int


def _seconds(hours, minutes, seconds):
    if float(seconds) >= 60 or (hours is not None and int(minutes) >= 60):
        raise ScriptError("minutes and seconds must be below 60")
    return int(hours or 0) * 3600 + int(minutes) * 60 + float(seconds)


def format_time(seconds):
    minutes, rest = divmod(round(seconds, 2), 60)
    return f"{int(minutes):02d}:{rest:05.2f}"


def parse_range(text):
    match = _RANGE.fullmatch(text.strip())
    if not match:
        raise ScriptError(
            f"expected a time range like [00:02-00:05], got: {text.strip()}")
    start, end = _seconds(*match.groups()[:3]), _seconds(*match.groups()[3:])
    if end <= start:
        raise ScriptError(f"the end must be after the start: {text.strip()}")
    return start, end


def parse_cuts(path):
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as error:
        raise ScriptError(f"cannot read {path}: {error}") from error
    ranges = []
    for number, line in enumerate(lines, 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        try:
            ranges.append(Range(*parse_range(line), number))
        except ScriptError as error:
            raise ScriptError(f"{path}:{number}: {error}") from None
    if not ranges:
        raise ScriptError(f"{path}: no time ranges found")
    return ranges


def check_within(ranges, duration, path):
    for item in ranges:
        if item.end > duration + END_TOLERANCE:
            raise ScriptError(
                f"{path}:{item.line}: ends at {format_time(item.end)}, but the "
                f"video is only {format_time(duration)} long")
