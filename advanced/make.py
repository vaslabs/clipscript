"""Makes the video a .clj script describes."""
from pathlib import Path

from advanced.encode import encode_with_layers
from advanced.evaluate import Script
from advanced.graph import build
from advanced.parser import parse
from advanced.reader import LangError, read
from advanced.video import show_time
from pipeline.media import check_output
from pipeline.timeline import ScriptError


def prepare(script_path, output=None):
    """Works everything out without encoding: the video, and ffmpeg's arguments."""
    if output:
        check_output(output, script_path)
    script = Script(Path(script_path).parent)
    try:
        text = Path(script_path).read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise ScriptError(f"cannot read {script_path}: {error}") from error
    try:
        video = script.run(parse(read(text)))
        if output:
            check_output(output, *script.files)
        inputs, graph, picture, sound = build(video)
    except LangError as error:
        raise ScriptError(error.describe(script_path)) from None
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
