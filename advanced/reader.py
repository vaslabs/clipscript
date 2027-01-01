"""Turns the text of a .clj script into nodes that remember where they were."""
import re
from dataclasses import dataclass

from pipeline.timeline import ScriptError


class LangError(ScriptError):
    """A mistake at a (line, column) of the script, or None if that isn't known."""

    def __init__(self, message, pos):
        super().__init__(message)
        self.message, self.pos = message, pos
        self.calls = []  # (function name, position) from the inside out

    def describe(self, path):
        trail = ", ".join(f"in {name}" + (f", used at {pos[0]}:{pos[1]}" if pos else "")
                          for name, pos in self.calls)
        place = f"{path}:{self.pos[0]}:{self.pos[1]}" if self.pos else path
        return f"{place}: {self.message}" + (f" ({trail})" if trail else "")


@dataclass(frozen=True)
class Node:
    value: object
    pos: tuple[int, int]


class List(Node): pass
class Vector(Node): pass
class Symbol(Node): pass
class Keyword(Node): pass
class String(Node): pass
class Number(Node): pass
class Time(Node): pass
class Length(Node): pass


_SKIP = re.compile(r"(?:[\s,]|;[^\n]*)*")
_STRING = re.compile(r'"((?:[^"\\\n]|\\[^\n])*)(")?')
_ATOM = re.compile(r'[^\s,;()\[\]"]+')
_TIME = re.compile(r"(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)")
_NUMBER = re.compile(r"-?\d+(?:\.\d+)?")
_LENGTH = re.compile(r"(\d+(?:\.\d+)?)s")
OPTION = re.compile(r"[A-Za-z][\w-]*")
NAME = re.compile(r"[A-Za-z_][\w!?-]*")
_KEYWORD = re.compile(f":({OPTION.pattern})")
_SYMBOL = re.compile(f"->|{NAME.pattern}")
_CLOSER = {"(": ")", "[": "]"}


def _atom(text, pos):
    if match := _TIME.fullmatch(text):
        hours, minutes, seconds = match.groups()
        if float(seconds) >= 60 or (hours and int(minutes) >= 60):
            raise LangError("minutes and seconds must be below 60", pos)
        return Time(int(hours or 0) * 3600 + int(minutes) * 60 + float(seconds), pos)
    if match := _LENGTH.fullmatch(text):
        return Length(float(match[1]), pos)
    if _NUMBER.fullmatch(text):
        return Number(float(text), pos)
    if match := _KEYWORD.fullmatch(text):
        return Keyword(match[1], pos)
    if _SYMBOL.fullmatch(text):
        return Symbol(text, pos)
    start, dash, end = text.partition("-")
    if dash and _TIME.fullmatch(start) and _TIME.fullmatch(end):
        raise LangError(f"write a range with a space: [{start} {end}]", pos)
    raise LangError(f"can't read {text}", pos)


def _string(text, start, position):
    match = _STRING.match(text, start)
    if not match[2]:
        raise LangError("this text is never closed", position(start))
    for escape in re.finditer(r"\\(.)", match[1]):
        if escape[1] not in '"\\':
            raise LangError(f'unknown escape {escape[0]}; only \\" and \\\\ exist',
                            position(start + 1 + escape.start()))
    return String(re.sub(r"\\(.)", r"\1", match[1]), position(start)), match.end()


def read(text):
    def position(index):
        return (text.count("\n", 0, index) + 1,
                index - text.rfind("\n", 0, index))

    top, open_forms = [], []  # open_forms: (bracket, position, items)
    suspect = None
    index = _SKIP.match(text).end()
    while index < len(text):
        character, pos = text[index], position(index)
        items = open_forms[-1][2] if open_forms else top
        if character in "([":
            if character == "(" and pos[1] == 1 and open_forms and not suspect:
                # Forms starting a line are nearly always top-level ones, so if
                # a ) turns out to be missing, it was missing before this.
                suspect = open_forms[-1][:2]
            open_forms.append((character, pos, []))
            index += 1
        elif character in ")]":
            if not open_forms:
                raise LangError(f"this {character} has no matching "
                                f"{'(' if character == ')' else '['}", pos)
            bracket, start, children = open_forms.pop()
            if character != _CLOSER[bracket]:
                raise LangError(f"expected {_CLOSER[bracket]} to close the {bracket} "
                                f"at {start[0]}:{start[1]}, but found {character}", pos)
            parent = open_forms[-1][2] if open_forms else top
            parent.append((List if bracket == "(" else Vector)(tuple(children), start))
            index += 1
        elif character == '"':
            node, index = _string(text, index, position)
            items.append(node)
        else:
            match = _ATOM.match(text, index)
            items.append(_atom(match[0], pos))
            index = match.end()
        index = _SKIP.match(text, index).end()
    if open_forms:
        bracket, pos = suspect or open_forms[-1][:2]
        raise LangError(f"this {bracket} is never closed", pos)
    return top
