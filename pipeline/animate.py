"""How each animation moves a caption over time."""
from dataclasses import dataclass

# Seconds each entrance takes. Typewriter depends on the length of the text.
ENTRANCE = {"fade-in": 0.5, "slide-up": 0.5, "slide-down": 0.5, "slide-left": 0.5,
            "slide-right": 0.5, "pop": 0.4, "bounce": 0.9}
CHARACTERS_PER_SECOND = 20
EXIT = 0.25
# Short captions squeeze both, so the text always rests in between.
MAX_ENTRANCE_SHARE, MAX_EXIT_SHARE = 0.6, 0.2

SLIDE_DISTANCE = 0.3
BOUNCE_HEIGHT = 0.4
DIRECTIONS = {"slide-up": (0, 1), "slide-down": (0, -1),
              "slide-left": (1, 0), "slide-right": (-1, 0)}


@dataclass(frozen=True)
class State:
    """How a caption differs from resting; the defaults are at rest."""
    alpha: float = 1
    dx: float = 0      # share of the frame's width
    dy: float = 0      # share of the frame's height
    scale: float = 1
    reveal: float = 1  # share of the characters shown


def _ease_out(t):
    return 1 - (1 - t) ** 3


def _overshoot(t):
    return 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2


def _bounce(t):
    """Falls from 0 to 1, rebounding three times."""
    for start, offset, floor in ((1, 0, 0), (2, 1.5, 0.75), (2.5, 2.25, 0.9375)):
        if t < start / 2.75:
            return 7.5625 * (t - offset / 2.75) ** 2 + floor
    return 7.5625 * (t - 2.625 / 2.75) ** 2 + 0.984375


def _enter(name, t):
    fade = min(1, t * 2)
    if name in DIRECTIONS:
        x, y = DIRECTIONS[name]
        left = SLIDE_DISTANCE * (1 - _ease_out(t))
        return State(alpha=fade, dx=x * left, dy=y * left)
    if name == "pop":
        return State(alpha=fade, scale=max(0, _overshoot(t)))
    if name == "bounce":
        return State(alpha=min(1, t * 5), dy=-BOUNCE_HEIGHT * (1 - _bounce(t)))
    if name == "typewriter":
        return State(reveal=t)
    return State(alpha=t)


def state(name, elapsed, duration, characters):
    if name == "none":
        return State()
    wanted = (characters / CHARACTERS_PER_SECOND if name == "typewriter"
              else ENTRANCE[name])
    entrance = min(wanted, duration * MAX_ENTRANCE_SHARE)
    leaving = min(EXIT, duration * MAX_EXIT_SHARE)
    if elapsed < entrance:
        return _enter(name, elapsed / entrance)
    if elapsed > duration - leaving:
        return State(alpha=max(0, (duration - elapsed) / leaving))
    return State()
