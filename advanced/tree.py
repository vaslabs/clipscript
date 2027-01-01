"""The syntax tree: what a script says, whatever it was written in.

The parser makes it from a .clj script and the interpreter runs it. `pos` is where a
node was in the script, as (line, column), and `name_pos` where its name was. Nodes that
a program made have neither.
"""
from dataclasses import dataclass

Position = tuple[int, int] | None


@dataclass(frozen=True)
class Text:
    value: str
    pos: Position = None


@dataclass(frozen=True)
class Number:
    value: float
    pos: Position = None


@dataclass(frozen=True)
class Option:
    """An option such as :top, without its colon."""
    value: str
    pos: Position = None


@dataclass(frozen=True)
class Time:
    """A moment on a video's clock, such as 01:10."""
    seconds: float
    pos: Position = None


@dataclass(frozen=True)
class Length:
    """An amount of time, such as 1s."""
    seconds: float
    pos: Position = None


@dataclass(frozen=True)
class Name:
    """The value of a definition or a parameter."""
    name: str
    pos: Position = None


@dataclass(frozen=True)
class Range:
    start: object
    end: object
    pos: Position = None


@dataclass(frozen=True)
class Call:
    """One use of a step or a function. The video is its first argument."""
    name: str
    args: tuple
    pos: Position = None
    name_pos: Position = None


@dataclass(frozen=True)
class Param:
    name: str
    pos: Position = None


@dataclass(frozen=True)
class ValueDef:
    name: str
    value: object
    pos: Position = None
    name_pos: Position = None


@dataclass(frozen=True)
class FunctionDef:
    name: str
    params: tuple[Param, ...]
    body: object
    pos: Position = None
    name_pos: Position = None


@dataclass(frozen=True)
class Script:
    definitions: tuple
    result: object  # the expression that makes the video, or None if there is none
    source: str | None = None  # the script's name, for messages
