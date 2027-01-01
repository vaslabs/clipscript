"""Makes the video that a .clj script, or its syntax tree as JSON, describes."""
from pathlib import Path

from advanced.encode import encode_with_layers
from advanced.evaluate import Script
from advanced.graph import build
from advanced.parser import parse
from advanced.portable import loads
from advanced.reader import LangError, read
from advanced.video import show_time
from pipeline.media import check_output
from pipeline.timeline import ScriptError


def load(script_path):
    """The tree.Script in a .clj script, or in a .json file."""
    is_json = Path(script_path).suffix.lower() == ".json"
    try:
        # Some Windows programs start a file with a byte order mark.
        text = Path(script_path).read_text(encoding="utf-8-sig" if is_json else "utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise ScriptError(f"cannot read {script_path}: {error}") from error
    try:
        return loads(text) if is_json else parse(read(text))
    except LangError as error:
        raise ScriptError(error.describe(script_path)) from None
    except ScriptError as error:
        raise ScriptError(f"{script_path}: {error}") from None
    except RecursionError:
        raise ScriptError(f"{script_path}: the script is nested too deeply") from None


def prepare(script_path, output=None):
    """Works everything out without encoding: the video, and ffmpeg's arguments."""
    if output:
        check_output(output, script_path)
    described = load(script_path)
    script = Script(Path(script_path).parent)
    try:
        video = script.run(described)
        if output:
            check_output(output, *script.files)
        inputs, graph, picture, sound = build(video)
    except LangError as error:
        raise ScriptError(error.describe(described.source or script_path)) from None
    except RecursionError:
        raise ScriptError(f"{script_path}: the script is nested too deeply") from None
    maps = ["-map", f"[{picture}]"] + (["-map", f"[{sound}]"] if sound else [])
    return video, [*inputs, "-filter_complex", graph, *maps]


def make(script_path, output):
    video, args = prepare(script_path, output)
    encode_with_layers(args, output)
    return video


def main(args):
    output = args[1] if len(args) > 1 else "final.mp4"
    video = make(args[0], output)
    print(f"{output}: {video.parts} part(s), {show_time(video.length)}")
