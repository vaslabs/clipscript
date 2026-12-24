"""Talking to ffprobe and ffmpeg."""
import json
import os
import subprocess
import sys
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

from pipeline.timeline import ScriptError, show_time

ENCODING = ["-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            "-movflags", "+faststart"]

VIDEO_SUFFIXES = (".mp4", ".mov", ".mkv")


@dataclass(frozen=True)
class MediaInfo:
    duration: float
    width: int
    height: int
    fps: Fraction
    has_audio: bool


def describe(video):
    """The facts about anything with a size, rate, duration and sound."""
    sound = "with sound" if video.has_audio else "no sound"
    return (f"{video.width}x{video.height}, {float(video.fps):.4g} fps, "
            f"{show_time(video.duration)}, {sound}")


def file_url(path):
    """Stops ffmpeg reading a colon in a file name as a protocol."""
    return f"file:{path}"


def probe(path):
    if not Path(path).is_file():
        raise ScriptError(f"video not found: {path}")
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-of", "json", "-show_entries",
         "format=duration:stream=codec_type,width,height,avg_frame_rate",
         file_url(path)], capture_output=True, text=True)
    if result.returncode:
        raise ScriptError(f"cannot read video {path}: {result.stderr.strip()}")
    data = json.loads(result.stdout)
    streams = data.get("streams", [])
    video = next((s for s in streams if s["codec_type"] == "video"), None)
    # A cover picture inside a music file has no frame rate.
    if (video is None or "duration" not in data["format"]
            or video["avg_frame_rate"].startswith("0/")):
        raise ScriptError(f"not a usable video: {path}")
    return MediaInfo(float(data["format"]["duration"]),
                     video["width"], video["height"],
                     Fraction(video["avg_frame_rate"]),
                     any(s["codec_type"] == "audio" for s in streams))


def check_sound(path):
    """Makes sure a file has sound that can be used as music."""
    if not Path(path).is_file():
        raise ScriptError(f"music not found: {path}")
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
         "stream=index", "-of", "csv=p=0", file_url(path)],
        capture_output=True, text=True)
    if result.returncode:
        raise ScriptError(f"cannot read music {path}: {result.stderr.strip()}")
    if not result.stdout.strip():
        raise ScriptError(f"there is no sound in {path}")


def check_output(output, *inputs):
    """Refuses to replace a file being read, or to write to a non-video name."""
    for path in inputs:
        if Path(output).resolve() == Path(path).resolve():
            raise ScriptError(f"refusing to overwrite input file {path}")
    if Path(output).suffix.lower() not in VIDEO_SUFFIXES:
        raise ScriptError(f"the output must be a video file such as final.mp4, "
                          f"not {output}")


def encode(args, output, frames=(), pass_fds=()):
    """Runs ffmpeg, feeding it `frames` (bytes) on standard input.

    `pass_fds` are open files that ffmpeg may read as pipe:N.
    `output` is only replaced once encoding has succeeded.
    """
    output = Path(output)
    partial = output.with_name(f".{output.stem}.partial{output.suffix}")
    progress = ["-stats"] if sys.stderr.isatty() else []
    process = subprocess.Popen(
        ["ffmpeg", "-hide_banner", "-v", "error", *progress, "-nostdin", "-y",
         *args, *ENCODING, file_url(partial)], stdin=subprocess.PIPE,
        pass_fds=pass_fds)
    try:
        try:
            for frame in frames:
                process.stdin.write(frame)
            process.stdin.close()
        except BrokenPipeError:
            pass  # ffmpeg stopped reading; its exit status says why
        if process.wait():
            raise ScriptError(f"ffmpeg failed while writing {output}")
        os.replace(partial, output)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        partial.unlink(missing_ok=True)
