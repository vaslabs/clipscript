"""Videos as immutable values: each records how it is made from others."""
from dataclasses import dataclass, replace
from fractions import Fraction
from pathlib import Path

from pipeline.timeline import END_TOLERANCE, ScriptError

MAX_PARTS = 100


@dataclass(frozen=True)
class Source:
    path: Path
    start: float
    length: float


@dataclass(frozen=True)
class Trim:
    video: "Video"
    start: float
    length: float


@dataclass(frozen=True)
class Join:
    videos: tuple["Video", ...]


@dataclass(frozen=True)
class Video:
    width: int
    height: int
    fps: Fraction
    has_audio: bool
    start: float    # the clock: what times in the script refer to
    end: float
    length: float   # seconds as watched
    made_by: object
    parts: int = 1  # how many pieces of recordings it takes

    def position(self, time):
        """Seconds as watched from the beginning, for a time on the clock."""
        return (time - self.start) * self.length / (self.end - self.start)


@dataclass(frozen=True)
class Range:
    start: float
    end: float

    def __str__(self):
        return f"{show_time(self.start)}-{show_time(self.end)}"


def show_time(seconds):
    minutes, rest = divmod(round(seconds, 2), 60)
    return f"{int(minutes):02d}:{rest:05.2f}".rstrip("0").rstrip(".")


def inside(video, wanted):
    """The range, checked against the video's clock."""
    if (wanted.start < video.start or wanted.start >= video.end
            or wanted.end > video.end + END_TOLERANCE):
        raise ScriptError(f"this range is {wanted}, but the video here is "
                          f"{Range(video.start, video.end)}")
    return Range(wanted.start, min(wanted.end, video.end))


def recording(path, info):
    return Video(info.width, info.height, info.fps, info.has_audio,
                 0, info.duration, info.duration, Source(path, 0, info.duration))


def cut(video, wanted):
    span = inside(video, wanted)
    start = round(video.position(span.start), 6)
    length = round(video.position(span.end) - start, 6)
    if isinstance(video.made_by, Source):
        # Read less of the recording, instead of decoding it all and trimming.
        source = video.made_by
        made_by = Source(source.path, round(source.start + start, 6), length)
    else:
        made_by = Trim(video, start, length)
    return replace(video, start=span.start, end=span.end, length=length,
                   made_by=made_by)


def join(videos):
    parts = sum(video.parts for video in videos)
    if parts > MAX_PARTS:
        raise ScriptError(f"this joins {parts} parts; a video can have at most {MAX_PARTS}")
    length = round(sum(video.length for video in videos), 6)
    return replace(videos[0], start=0, end=length, length=length, parts=parts,
                   has_audio=any(video.has_audio for video in videos),
                   made_by=Join(tuple(videos)))
