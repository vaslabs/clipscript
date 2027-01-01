"""Videos as immutable values: each records how it is made from others."""
import math
from dataclasses import dataclass, field, replace
from fractions import Fraction
from pathlib import Path

from pipeline.fonts import DEFAULT_FONT
from pipeline.media import MediaInfo
from pipeline.render import Sprite, layout
from pipeline.timeline import END_TOLERANCE, Caption, ScriptError, show_time

MAX_PARTS = 100
SLOWEST = 0.1
CLOSEST = 10
SMALLEST_CROP = 64  # pixels, each way
VERTICAL_SIZE = 1080, 1920
# Phone apps cover the top and bottom of vertical videos with their own buttons
# and captions, so text stays out of these shares of the height.
COVERED_TOP, COVERED_BOTTOM = 0.14, 0.2
DENOISE_MODES = ("gentle", "strong", "voice")


@dataclass(frozen=True)
class Range:
    start: float
    end: float

    def __str__(self):
        return f"{show_time(self.start)}-{show_time(self.end)}"


@dataclass(frozen=True)
class Source:
    path: Path
    start: float
    length: float
    info: MediaInfo = field(default=None, compare=False)


@dataclass(frozen=True)
class Trim:
    video: "Video"
    start: float
    length: float


@dataclass(frozen=True)
class Join:
    videos: tuple["Video", ...]


@dataclass(frozen=True)
class Slow:
    video: "Video"
    factor: float
    when: Range | None = None  # on the clock; None is all of it


@dataclass(frozen=True)
class Zoom:
    video: "Video"
    amount: float
    position: tuple[str, str]
    when: Range | None = None  # on the clock; None is all of it


@dataclass(frozen=True)
class Crop:
    """Keeps the part at these pixels, in the size of the video this makes."""
    video: "Video"
    x: int
    y: int


@dataclass(frozen=True)
class Vertical:
    video: "Video"
    fit: object  # "blur", or the position to crop towards


@dataclass(frozen=True)
class Filtered:
    """Made by an extension; see advanced.extension.filtered."""
    video: "Video"
    picture: object
    sound: object
    steady: bool
    when: Range | None = None  # on the clock; None is all of it


@dataclass(frozen=True)
class Text:
    video: "Video"
    caption: Caption  # what it says and how it looks
    sprite: Sprite    # the drawn text
    start: float      # seconds as watched, like length
    length: float


@dataclass(frozen=True)
class Mute:
    video: "Video"
    when: Range | None = None  # on the clock; None is all of it


@dataclass(frozen=True)
class Denoise:
    video: "Video"
    mode: str  # one of DENOISE_MODES


@dataclass(frozen=True)
class Music:
    video: "Video"
    path: Path
    volume: float


@dataclass(frozen=True)
class FadeOut:
    video: "Video"
    length: float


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
    # Where slow motion starts or ends: (time on the clock, seconds as watched).
    paces: tuple[tuple[float, float], ...] = ()

    def position(self, time):
        """Seconds as watched from the beginning, for a time on the clock."""
        points = [(self.start, 0), *self.paces, (self.end, self.length)]
        # The first stretch that reaches this time, or else the last one.
        i = next((i for i, (end, _) in enumerate(points[1:-1]) if time <= end), len(points) - 2)
        (start, seen), (end, last) = points[i:i + 2]
        return seen + (time - start) * (last - seen) / (end - start)


def inside(video, wanted):
    """The range, checked against the video's clock."""
    if (wanted.start < video.start or wanted.start >= video.end
            or wanted.end > video.end + END_TOLERANCE):
        raise ScriptError(f"this range is {wanted}, but the video here is "
                          f"{Range(video.start, video.end)}")
    return Range(wanted.start, min(wanted.end, video.end))


def recording(path, info):
    return Video(info.width, info.height, info.fps, info.has_audio,
                 0, info.duration, info.duration, Source(path, 0, info.duration, info))


def _watched(video, wanted):
    """The checked range, and its start and length in seconds as watched."""
    span = inside(video, wanted)
    start = round(video.position(span.start), 6)
    return span, start, round(video.position(span.end) - start, 6)


def _left(when, span):
    """What a cut leaves of an effect's time, or None."""
    if when and max(when.start, span.start) < min(when.end, span.end):
        return Range(max(when.start, span.start), min(when.end, span.end))
    return None


def cut(video, wanted):
    span, start, length = _watched(video, wanted)
    # Cutting before these gives the same picture, and lets the cut reach the
    # recording itself, so that less of it is read.
    if isinstance(video.made_by, Slow):
        before, rest = video.made_by, cut(video.made_by.video, span)
        when = _left(before.when, span)
        return rest if before.when and not when else slow(rest, before.factor, when)
    if isinstance(video.made_by, Mute):
        before, rest = video.made_by, cut(video.made_by.video, span)
        when = _left(before.when, span)
        return rest if before.when and not when else mute(rest, when)
    if isinstance(video.made_by, Denoise):
        return denoise(cut(video.made_by.video, span), video.made_by.mode)
    if isinstance(video.made_by, Zoom):
        before, rest = video.made_by, cut(video.made_by.video, span)
        when = _left(before.when, span)
        if before.when and not when:
            return rest
        return zoom(rest, before.amount, before.position, when)
    if isinstance(video.made_by, Crop):
        before = cut(video.made_by.video, span)
        return replace(before, width=video.width, height=video.height,
                       made_by=replace(video.made_by, video=before))
    if isinstance(video.made_by, Vertical):
        return vertical(cut(video.made_by.video, span), video.made_by.fit)
    if isinstance(video.made_by, Filtered) and video.made_by.steady:
        before, rest = video.made_by, cut(video.made_by.video, span)
        when = _left(before.when, span)
        if before.when and not when:
            return rest
        return filtered(rest, replace(before, video=rest, when=when))
    if isinstance(video.made_by, Source):
        # Read less of the recording, instead of decoding it all and trimming.
        source = video.made_by
        made_by = replace(source, start=round(source.start + start, 6), length=length)
    else:
        made_by = Trim(video, start, length)
    paces = tuple((time, round(watched - start, 6)) for time, watched in video.paces
                  if span.start < time < span.end)
    return replace(video, start=span.start, end=span.end, length=length, paces=paces,
                   made_by=made_by)


def join(videos):
    parts = sum(video.parts for video in videos)
    if parts > MAX_PARTS:
        raise ScriptError(f"this joins {parts} parts; a video can have at most {MAX_PARTS}")
    length = round(sum(video.length for video in videos), 6)
    return replace(videos[0], start=0, end=length, length=length, parts=parts,
                   paces=(),
                   has_audio=any(video.has_audio for video in videos),
                   made_by=Join(tuple(videos)))


def slow(video, factor, when=None):
    if not SLOWEST <= factor < 1:
        raise ScriptError(f"slow needs a number between {SLOWEST} and 1; "
                          "0.5 is half speed")
    first, last = ((video.position(when.start), video.position(when.end)) if when
                   else (0, video.length))

    def later(watched):
        """When something is seen now that was seen at this time before."""
        slowed = min(max(watched - first, 0), last - first)
        return round(watched - slowed + slowed / factor, 6)

    points = {time: later(watched) for time, watched in video.paces}
    if when:
        points |= {when.start: later(first), when.end: later(last)}
    paces = tuple((time, points[time]) for time in sorted(points)
                  if video.start < time < video.end)
    return replace(video, length=later(video.length), paces=paces,
                   made_by=Slow(video, factor, when))


def zoom(video, amount, position=("center", "center"), when=None):
    if not 1 <= amount <= CLOSEST:
        raise ScriptError(f"zoom needs a number between 1 and {CLOSEST}; "
                          "2 makes everything twice as big")
    return replace(video, made_by=Zoom(video, amount, position, when))


def _pixels(share, whole):
    """The nearest even number of pixels; halfway goes up, unlike with round()."""
    return 2 * math.floor(share * whole / 2 + 0.5)


def crop(video, left, top, width, height):
    """Keeps a part, given as shares of the picture.

    web/ has to give the same pixels. Sizes don't depend on the place, so that parts
    with equal shares can be joined as they are. Places are even too, because color
    is stored for pairs of pixels.
    """
    for start, size, where, long, end in ((left, width, "left", "wide", "right"),
                                          (top, height, "top", "high", "bottom")):
        if start + size > 1 + 1e-9:  # sums of such numbers may be a hair too big
            raise ScriptError(f"this part starts {start:g} from the {where} and is {size:g} "
                              f"{long}, which goes past the {end} of the picture; together "
                              "they can be at most 1")
    w, h = _pixels(width, video.width), _pixels(height, video.height)
    if min(w, h) < SMALLEST_CROP:
        raise ScriptError(f"this keeps only {w}x{h} pixels of {video.width}x{video.height}; "
                          f"it has to be at least {SMALLEST_CROP}x{SMALLEST_CROP}")
    x = min(_pixels(left, video.width), video.width - w)
    y = min(_pixels(top, video.height), video.height - h)
    return replace(video, width=w, height=h, made_by=Crop(video, x, y))


def mute(video, when=None):
    if when and not video.has_audio:
        return video
    return replace(video, has_audio=video.has_audio and when is not None,
                   made_by=Mute(video, when))


def denoise(video, mode="gentle"):
    return replace(video, made_by=Denoise(video, mode))


def music(video, path, volume=0.5):
    if not 0 <= volume <= 1:
        raise ScriptError("the volume must be between 0 and 1")
    return replace(video, has_audio=True, made_by=Music(video, path, volume))


def fade_out(video, length=1.0):
    if length <= 0:
        raise ScriptError("the fade must be longer than 0s")
    if length > video.length:
        raise ScriptError(f"the fade is {length:g}s, but the video here is only "
                          f"{show_time(video.length)} long")
    return replace(video, made_by=FadeOut(video, length))


def vertical(video, fit=("center", "center")):
    width, height = VERTICAL_SIZE
    return replace(video, width=width, height=height, made_by=Vertical(video, fit))


def filtered(video, how):
    return replace(video, made_by=how)


def margins_y(video):
    """Top and bottom margins for a phone-shaped video, or None for any other."""
    if video.width * VERTICAL_SIZE[1] <= video.height * VERTICAL_SIZE[0]:
        return round(video.height * COVERED_TOP), round(video.height * COVERED_BOTTOM)
    return None


def text(video, words, when=None, animation="pop", position=("bottom", "center"),
         size="default", color=None, font=DEFAULT_FONT):
    start, length = 0, video.length
    if when is not None:
        _, start, length = _watched(video, when)
    looks = {"size": size} if color is None else {"size": size, "color": color}
    caption = Caption(start, start + length, 0, words, animation, *position, font=font,
                      **looks)
    sprite = layout(caption, video.width, video.height, margins_y(video))
    return replace(video, made_by=Text(video, caption, sprite, start, length))
