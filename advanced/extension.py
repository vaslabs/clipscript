"""What an extension needs, and how extensions are found and checked.

An extension adds one step to the language. It is one file, named after the step:
black_and_white.py is the step black-and-white. See extensions/ for examples.
"""
import importlib.util
import os
from dataclasses import dataclass
from pathlib import Path

from advanced import video as videos
from advanced.graph import filter_value
from advanced.reader import Keyword, Length
from advanced.video import Filtered, Range, Video
from pipeline.media import file_url
from pipeline.timeline import ScriptError

__all__ = ["Keyword", "Length", "Range", "ScriptError", "Used", "Video", "extension",
           "file_url", "filter_value", "filtered", "videos"]

ALLOWED_LICENCES = ("MIT", "MIT-0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Apache-2.0",
                    "ISC", "CC0-1.0", "Unlicense", "Public domain", "OFL-1.1")
SHARED = Path(__file__).resolve().parent.parent / "extensions"


@dataclass(frozen=True)
class Used:
    """Something from elsewhere: a library, a model, a font, copied code."""
    name: str
    source: str         # where it came from, as https://...
    licence: str        # its SPDX name, such as MIT; "" if none is stated
    approved: str = ""  # who agreed to a licence outside ALLOWED_LICENCES, and why


def extension(*, usage="", about="", example="", uses=None):
    """Marks the function that does the step, and describes it.

    `uses` lists everything from elsewhere; [] means only what ffmpeg and this
    project already have.
    """
    def mark(run):
        run.description = usage, about, example, uses
        return run
    return mark


def filtered(video, picture=None, sound=None, steady=False, when=None):
    """The video with ffmpeg filters applied to its picture, its sound or both.

    Each is a filter such as "hue=s=0", or a function (graph, label, video) that
    calls graph.input and graph.add and returns the new label. The size, frame rate
    and length must stay the same.

    `steady` means the filter does the same at every moment; random grain counts,
    as no moment is special. A later cut then reads
    only what it needs of the recording. Leave it out for anything that depends on
    time, such as a fade.

    `when` is a Range on the clock, from call.during, for a part of the time only. The
    filter still gets every frame, but the sound it gets is silent outside of this time.
    """
    return videos.filtered(video, Filtered(video, picture, sound, steady, when))


def personal_folder():
    settings = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(os.environ.get("CLIPSCRIPT_EXTENSIONS")
                or Path(settings) / "clipscript/extensions")


def _describe(name, module):
    marked = [value for value in vars(module).values() if hasattr(value, "description")]
    if len(marked) != 1:
        raise ScriptError("the file needs exactly one function marked with @extension")
    usage, about, example, uses = marked[0].description
    if not usage.startswith(f"({name}"):
        raise ScriptError(f"its usage has to start with ({name}")
    if len(about) < 10:
        raise ScriptError("its about has to say what it does")
    if name not in example:
        raise ScriptError(f"its example has to use {name}")
    if uses is None:
        raise ScriptError("its uses are missing; write uses=[] if it uses nothing "
                          "from elsewhere")
    for used in uses:
        if not used.source.startswith("https://"):
            raise ScriptError(f"the source of {used.name} has to be an https:// address")
        if used.licence not in ALLOWED_LICENCES and not used.approved:
            stated = f"the licence {used.licence}" if used.licence else "no licence"
            raise ScriptError(f"{used.name} has {stated}, so a person has to decide "
                              "whether it may be used")
    return marked[0], usage, about, example, tuple(uses)


def find():
    """Yields (name, description or None, problem) for each extension."""
    seen = set()
    for folder in (SHARED, personal_folder()):
        for path in sorted(folder.glob("[!_]*.py")):
            if path.stem.startswith("test_"):
                continue
            name = path.stem.replace("_", "-")
            if name in seen:
                continue  # the shared one, once merged, replaces a personal copy
            seen.add(name)
            try:
                spec = importlib.util.spec_from_file_location(
                    f"clipscript_extension_{path.stem}", path)
                module = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(module)
                yield name, _describe(name, module), ""
            except Exception as error:
                yield name, None, str(error) or type(error).__name__
