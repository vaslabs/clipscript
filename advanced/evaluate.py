"""Works out which video a script describes. Nothing is encoded here."""
import difflib
from dataclasses import dataclass
from pathlib import Path

from advanced import extension, tree
from advanced import video as videos
from advanced.parser import parse
from advanced.reader import Keyword, LangError, Length, Node, Time
from advanced.video import Range, Video
from pipeline.fonts import DEFAULT_FONT, FONTS, FontError, check_file
from pipeline.media import check_sound, probe
from pipeline.timeline import ANIMATIONS, ScriptError, parse_color

MAX_EVALUATIONS = 10_000
SPECIAL = ("->", "def", "defn")


class Value(Node):
    """An argument that has been worked out, with the place it came from."""


@dataclass(frozen=True)
class Step:
    usage: str
    about: str
    run: object
    # Only for extensions:
    extension: bool = False
    example: str = ""
    uses: tuple = ()
    problem: str = ""  # why it can't be used


STEPS = {}


def step(name, usage, about):
    def register(run):
        STEPS[name] = Step(usage, about, run)
        return run
    return register


def load_extensions():
    """Adds the extensions to STEPS, once. Built-in steps can't be replaced."""
    if load_extensions.done:
        return
    load_extensions.done = True
    for name, description, problem in extension.find():
        if name in STEPS or name in SPECIAL:
            continue
        run, usage, about, example, uses = description or (None, "", "", "", ())
        STEPS[name] = Step(usage, about, run, True, example, uses, problem)


load_extensions.done = False

_KINDS = {str: "text", float: "a number", Video: "a video", Range: "a range",
          Time: "a time", Length: "a length", Keyword: "an option"}


def suggest(name, known, prefix=""):
    close = difflib.get_close_matches(name, known, 1)
    return f", did you mean {prefix}{close[0]}?" if close else ""


def kind(value):
    return _KINDS[type(value)]


class Call:
    """One use of a step."""

    def __init__(self, name, args, pos, script):
        self.name, self.args, self.pos, self.script = name, args, pos, script

    def wrong(self, message, pos):
        return LangError(f"{message}; {self.name} is used like {STEPS[self.name].usage}",
                         pos)

    def error(self, message, arg=None):
        """A mistake in the script, at an argument or at the whole step."""
        return LangError(message, arg.pos if arg else self.pos)

    def file(self, index):
        """The path of a file the script names, next to the script."""
        path = self.script.folder / self.args[index].value
        self.script.files.add(path)
        if not path.is_file():
            raise self.error(f"file not found: {path}", self.args[index])
        return path

    def position(self, arg):
        """(vertical, horizontal) for an option such as :top-left."""
        return _position(arg)

    def during(self, video, arg):
        """The range of an argument, checked against the video's clock."""
        try:
            return videos.inside(video, arg.value)
        except ScriptError as error:
            raise self.error(str(error), arg) from None

    def _take_options(self, first, types):
        """At most one of each type, in any order, with where each one is."""
        found = [None] * len(types)
        for arg in self.args[first:]:
            for i, wanted in enumerate(types):
                if isinstance(arg.value, wanted):
                    if found[i]:
                        raise self.wrong(f"there is already {_KINDS[wanted]}", arg.pos)
                    found[i] = arg
                    break
            else:
                raise self.wrong(f"{kind(arg.value)} is not expected here", arg.pos)
        return found

    def take(self, *types, optional=0, options=()):
        """The values of the arguments, which must be these types.

        The last `optional` ones may be left out, and are then None. `options` are
        types that may follow in any order. Those come back as arguments, with a
        .value and a .pos for error(), or None.
        """
        if options and len(self.args) >= len(types):
            for arg, wanted in zip(self.args, types):
                self.check(arg, wanted)
            return ([arg.value for arg in self.args[:len(types)]]
                    + self._take_options(len(types), options))
        if not len(types) - optional <= len(self.args) <= len(types):
            count = (f"{len(types) - optional} or {len(types)}" if optional
                     else len(types))
            counting = " counting the video" if types[0] is Video else ""
            raise self.wrong(f"{self.name} takes {count} arguments{counting}, "
                             f"but got {len(self.args)}", self.pos)
        for arg, wanted in zip(self.args, types):
            self.check(arg, wanted)
        values = [arg.value for arg in self.args]
        return values + [None] * (len(types) - len(values))

    def check(self, arg, wanted):
        if not isinstance(arg.value, wanted):
            raise self.wrong(f"this is {kind(arg.value)}, not {_KINDS[wanted]}", arg.pos)


@step("video", '(video "recording.mkv")',
      "Opens a recording. The file is looked up next to the script.")
def _video(call):
    (name,) = call.take(str)
    path = call.script.folder / name
    call.script.files.add(path)
    try:
        return videos.recording(path, call.script.probe(path))
    except ScriptError as error:
        raise LangError(str(error), call.args[0].pos) from None


@step("cut", "(cut video [01:10 01:25])",
      "Keeps only this part. Times inside it are still the recording's.")
def _cut(call):
    video, wanted = call.take(Video, Range)
    try:
        return videos.cut(video, wanted)
    except ScriptError as error:
        raise LangError(str(error), call.args[1].pos) from None


@step("join", "(join video1 video2 ...)",
      "Puts videos one after another. Times then start again from 00:00.")
def _join(call):
    if not call.args:
        raise call.wrong("join needs at least one video", call.pos)
    for arg in call.args:
        call.check(arg, Video)
    try:
        return videos.join([arg.value for arg in call.args])
    except ScriptError as error:
        raise LangError(str(error), call.pos) from None


_POSITIONS = {
    "bottom": ("bottom", "center"), "top": ("top", "center"),
    "center": ("center", "center"), "left": ("center", "left"),
    "right": ("center", "right"), "top-left": ("top", "left"),
    "top-right": ("top", "right"), "bottom-left": ("bottom", "left"),
    "bottom-right": ("bottom", "right")}


def _position(arg):
    name = arg.value.value
    if name not in _POSITIONS:
        raise LangError(f"unknown position :{name}{suggest(name, _POSITIONS, ':')}; the "
                        f"positions are {', '.join(':' + p for p in _POSITIONS)}", arg.pos)
    return _POSITIONS[name]


@step("slow", "(slow video 0.5 [01:10 01:12]), where the time may be left out",
      "Slow motion, sound included; 0.5 is half speed. From 0.1 to just under 1. "
      "Frames are repeated, so very slow parts look choppy. Without a time it "
      "is for the whole video.")
def _slow(call):
    video, factor, when = call.take(Video, float, Range, optional=1)
    if when is not None:
        try:
            when = videos.inside(video, when)
        except ScriptError as error:
            raise LangError(str(error), call.args[2].pos) from None
    try:
        return videos.slow(video, factor, when)
    except ScriptError as error:
        raise LangError(str(error), call.args[1].pos) from None


@step("zoom", "(zoom video 2 :center [01:10 01:12]), where the position and the time may "
              "be left out",
      "Makes the picture bigger, from 1 to 10 times, towards a position. Without a time "
      "it is for the whole video.")
def _zoom(call):
    video, amount, position, when = call.take(Video, float, options=(Keyword, Range))
    settings = {}
    if position:
        settings["position"] = _position(position)
    if when:
        try:
            settings["when"] = videos.inside(video, when.value)
        except ScriptError as error:
            raise LangError(str(error), when.pos) from None
    try:
        return videos.zoom(video, amount, **settings)
    except ScriptError as error:
        raise LangError(str(error), call.args[1].pos) from None


@step("crop", "(crop video 0.25 0.1 0.5 0.8)",
      "Keeps only a part of the picture, and the video gets the shape of that part. The "
      "numbers are its left, top, width and height, as shares of the picture from 0 to "
      "1. It is for the whole video. Use it before text and vertical.")
def _crop(call):
    for arg in call.args:
        if isinstance(arg.value, Range):
            raise call.error("crop is for the whole video, because a video can't change its "
                             "shape halfway; use zoom to show a part for some of the time", arg)
    video, *shares = call.take(Video, float, float, float, float)
    for share, arg in zip(shares, call.args[1:]):
        if not 0 <= share <= 1:
            raise call.wrong("the numbers go from 0 to 1, and 0.5 is half of the picture",
                             arg.pos)
    try:
        return videos.crop(video, *shares)
    except ScriptError as error:
        raise call.error(str(error), call.args[1]) from None


@step("vertical", "(vertical video :blur), where :blur may be a position such as :left, "
                  "or left out",
      "Makes it 1080x1920 for Reels: cropped towards a position, or :blur for the "
      "whole picture on a blurred background. Use it before text.")
def _vertical(call):
    video, fit = call.take(Video, Keyword, optional=1)
    if fit is None:
        return videos.vertical(video)
    options = {"blur": "blur", **_POSITIONS}
    if fit.value not in options:
        raise LangError(f"unknown option :{fit.value}{suggest(fit.value, options, ':')}; "
                        f"the options are {', '.join(':' + o for o in options)}",
                        call.args[1].pos)
    return videos.vertical(video, options[fit.value])


@step("mute", "(mute video [01:10 01:12]), where the time may be left out",
      "Removes the sound so far. Use it before music to replace the original sound. "
      "Without a time it is for the whole video.")
def _mute(call):
    video, when = call.take(Video, Range, optional=1)
    return videos.mute(video, when and call.during(video, call.args[1]))


@step("denoise", "(denoise video :strong), where :strong may be :voice or left out",
      "Removes steady noise. :strong also takes quiet details; :voice keeps only "
      "voices. Use it before music.")
def _denoise(call):
    video, mode = call.take(Video, Keyword, optional=1)
    if mode is None:
        return videos.denoise(video)
    if mode.value not in videos.DENOISE_MODES:
        raise LangError(
            f"unknown option :{mode.value}{suggest(mode.value, videos.DENOISE_MODES, ':')}; "
            f"the options are {', '.join(':' + m for m in videos.DENOISE_MODES)}",
            call.args[1].pos)
    return videos.denoise(video, mode.value)


@step("music", '(music video "track.mp3" 0.5), where the volume may be left out',
      "Adds music under the existing sound. The volume goes from 0 to 1, and is 0.5 "
      "if left out. The track plays once.")
def _music(call):
    video, name, volume = call.take(Video, str, float, optional=1)
    path = call.script.folder / name
    call.script.files.add(path)
    try:
        check_sound(path)
    except ScriptError as error:
        raise LangError(str(error), call.args[1].pos) from None
    if volume is None:
        return videos.music(video, path)
    try:
        return videos.music(video, path, volume)
    except ScriptError as error:
        raise LangError(str(error), call.args[2].pos) from None


@step("fade-out", "(fade-out video 1s), where the length may be left out",
      "Ends in black and silence. Usually the last step.")
def _fade_out(call):
    video, length = call.take(Video, Length, optional=1)
    try:
        return videos.fade_out(video, *([length.value] if length else []))
    except ScriptError as error:
        raise LangError(str(error), call.args[-1].pos) from None


# Each option word, with the setting it belongs to and its value.
_TEXT_OPTIONS = {
    **{name: ("position", place) for name, place in _POSITIONS.items()},
    **{name: ("animation", name) for name in ANIMATIONS},
    **{name: ("size", name) for name in ("small", "big")},
    **{name: ("font", name) for name in FONTS if name != DEFAULT_FONT}}


# The last ones can't be used, and are told apart from colors to say so.
_FONT_FILES = ".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"


def _text_option(call, arg):
    """The setting an option of `text` is for, and its value."""
    value = arg.value
    if isinstance(value, Range):
        return "when", value
    if isinstance(value, str) and value.lower().endswith(_FONT_FILES):
        path = call.file(call.args.index(arg))
        try:
            check_file(path)
        except FontError as error:
            raise LangError(str(error), arg.pos) from None
        return "font", path
    if isinstance(value, str):
        try:
            return "color", parse_color(value.lower())
        except ScriptError as error:
            raise LangError(str(error), arg.pos) from None
    if not isinstance(value, Keyword):
        raise call.wrong(f"{kind(value)} is not an option of text", arg.pos)
    if value.value not in _TEXT_OPTIONS:
        raise LangError(
            f"unknown option :{value.value}{suggest(value.value, _TEXT_OPTIONS, ':')}; "
            f"the options are {', '.join(':' + name for name in _TEXT_OPTIONS)}", arg.pos)
    return _TEXT_OPTIONS[value.value]


@step("text", '(text video "words" [01:10 01:15] :bottom :pop :big "#ffd400"), '
              "where only the words are required",
      "Shows text, for the whole video if no time is given. Options go in any "
      "order; without them it is :bottom, :pop, medium size, white and Montserrat.")
def _text(call):
    if len(call.args) < 2:
        raise call.wrong("text needs a video and some words", call.pos)
    video, words, *options = call.args
    call.check(video, Video)
    call.check(words, str)
    if not words.value.strip():
        raise LangError("the text is empty", words.pos)
    settings = {}
    for arg in options:
        name, value = _text_option(call, arg)
        if name in settings:
            label = "time range" if name == "when" else name
            raise LangError(f"the {label} is given twice", arg.pos)
        settings[name] = value
        if name == "when":
            try:
                videos.inside(video.value, value)
            except ScriptError as error:
                raise LangError(str(error), arg.pos) from None
    try:
        return videos.text(video.value, words.value.strip(), **settings)
    except ScriptError as error:
        raise LangError(str(error), words.pos) from None


class Script:
    def __init__(self, folder):
        load_extensions()
        self.folder = Path(folder)
        self.files = set()  # everything the script reads
        self.values, self.functions = {}, {}
        self._probed = {}
        self._evaluations = 0
        self._extensions_used = set()

    def probe(self, path):
        if path not in self._probed:
            self._probed[path] = probe(path)
        return self._probed[path]

    def run(self, script):
        """The Video that a tree.Script describes."""
        for definition in script.definitions:
            name = self._new_name(definition.name, definition.name_pos)
            if isinstance(definition, tree.ValueDef):
                self._check(definition.value, ())
                self.values[name] = self._evaluate(definition.value, {})
            else:
                params = []
                for param in definition.params:
                    params.append(self._new_name(param.name, param.pos, (*params, name)))
                self._check(definition.body, params)
                self.functions[name] = definition
        if script.result is None:
            raise LangError("this script makes no video; end it with an expression "
                            "such as (cut rec [01:10 01:25])", (1, 1))
        self._check(script.result, ())
        value = self._evaluate(script.result, {})
        if not isinstance(value, Video):
            raise LangError(f"the last expression must make a video, but this is "
                            f"{kind(value)}, not a video", script.result.pos)
        return value

    def _new_name(self, name, pos, taken=()):
        if (name in taken or name in self.values or name in self.functions
                or name in SPECIAL or name in self._extensions_used
                or name in STEPS and not STEPS[name].extension):
            # Extensions may be replaced, so that adding one can't break an older
            # script, but not after use: that could make a function call itself.
            raise LangError(f"the name {name} is already used", pos)
        return name

    # Names are checked before running, so mistakes in unused functions show too,
    # and a function can only use what is defined above it.

    def _check(self, node, params):
        if isinstance(node, tree.Name):
            name = node.name
            if name in params or name in self.values:
                return
            if name in self.functions or name in STEPS:
                raise LangError(f"{name} is a step, not a value; use it like "
                                f"({name} ...)", node.pos)
            raise LangError(f"unknown name {name}"
                            + suggest(name, [*params, *self.values]), node.pos)
        if isinstance(node, tree.Range):
            self._check(node.start, params)
            self._check(node.end, params)
        elif isinstance(node, tree.Call):
            args = node.args
            if args and args[0].pos and node.pos and args[0].pos < node.pos:
                # The video came through a ->, so it was written before this step, and
                # its mistakes are reported first.
                self._check(args[0], params)
                args = args[1:]
            self._check_step(node, params)
            for arg in args:
                self._check(arg, params)

    def _check_step(self, call, params):
        name, pos = call.name, call.name_pos
        if name in params or name in self.values:
            raise LangError(f"{name} is not a step, so it can't come right after (", pos)
        if name in self.functions:
            return
        if name in STEPS:
            if STEPS[name].extension:
                self._extensions_used.add(name)
            return
        known = [*sorted(STEPS), *self.functions]
        raise LangError(f"unknown step {name}" + suggest(name, known)
                        + f"; the steps are {', '.join(known)}", pos)

    # Evaluation

    def _evaluate(self, node, scope):
        self._evaluations += 1
        if self._evaluations > MAX_EVALUATIONS:
            raise LangError("this script takes too long to work out; do its "
                            "functions multiply each other?", node.pos)
        if isinstance(node, tree.Name):
            return scope[node.name] if node.name in scope else self.values[node.name]
        if isinstance(node, tree.Call):
            args = [Value(self._evaluate(arg, scope), arg.pos) for arg in node.args]
            return self._call(node.name, args, node.pos)
        if isinstance(node, tree.Range):
            return self._range(node, scope)
        # Steps get these as the reader's nodes, which extensions know too.
        if isinstance(node, tree.Option):
            return Keyword(node.value, node.pos)
        if isinstance(node, tree.Time):
            return Time(node.seconds, node.pos)
        if isinstance(node, tree.Length):
            return Length(node.seconds, node.pos)
        return node.value

    def _range(self, node, scope):
        ends = [self._evaluate(end, scope) for end in (node.start, node.end)]
        if not all(isinstance(end, Time) for end in ends):
            raise LangError("a range is two times, such as [01:10 01:25]", node.pos)
        start, end = (time.value for time in ends)
        if end <= start:
            raise LangError("the end must be after the start", node.pos)
        return Range(start, end)

    def _call(self, name, args, pos):
        if name not in self.functions:
            return self._call_step(name, args, pos)
        function = self.functions[name]
        if len(args) != len(function.params):
            raise LangError(
                f"{name} takes {len(function.params)} arguments "
                f"({' '.join(p.name for p in function.params)}), but got {len(args)}", pos)
        scope = {param.name: arg.value for param, arg in zip(function.params, args)}
        try:
            return self._evaluate(function.body, scope)
        except LangError as error:
            error.calls.append((name, pos))
            raise

    def _call_step(self, name, args, pos):
        step = STEPS[name]
        call = Call(name, args, pos, self)
        if not step.extension:
            return step.run(call)
        if step.problem:
            raise LangError(f"{name} can't be used: {step.problem}", pos)
        try:
            result = step.run(call)
        except LangError:
            raise
        except ScriptError as error:
            raise LangError(str(error), pos) from None
        except Exception as error:
            raise LangError(f"{name} failed: {error}", pos) from None
        if not isinstance(result, Video):
            raise LangError(f"{name} failed: it has to return a video", pos)
        return result


def evaluate(nodes, folder):
    return Script(folder).run(parse(nodes))


def describe_steps():
    """Everything a script can use, for people and for Claude."""
    load_extensions()
    lines = []
    for name, step in STEPS.items():
        if step.problem:
            lines += [f"{name} can't be used: {step.problem}", ""]
            continue
        lines += [step.usage, f"    {step.about}"]
        if name == "text":
            for setting in ("position", "animation", "size", "font"):
                words = " ".join(f":{word}" for word, (kind, _) in _TEXT_OPTIONS.items()
                                 if kind == setting)
                lines.append(f"    {setting}: {words}")
            lines[-1] += ', or a file of your own such as "MyFont.ttf"'
            lines.append('    color: a hex code such as "#ffd400"')
        if step.extension:
            lines.append(f"    Extension. Example: {step.example}")
        for used in step.uses:
            lines.append(f"    Uses {used.name} ({used.licence or 'no licence'}), "
                         f"{used.source}")
        lines.append("")
    return "\n".join([
        "Steps. The video comes first, so inside (-> video ...) it is left out:", "",
        *lines,
        "Also: (def name value), (defn name [video words] (step ...)), "
        "(-> video (step ...) ...)",
        f"Your own extensions go in {extension.personal_folder()}"])
