"""Talking to ffprobe and ffmpeg."""
import json
import os
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

from pipeline.timeline import ScriptError

ENCODING = ["-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            "-movflags", "+faststart"]


@dataclass(frozen=True)
class MediaInfo:
    duration: float
    width: int
    height: int
    fps: Fraction
    has_audio: bool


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
    if video is None or "duration" not in data["format"]:
        raise ScriptError(f"not a usable video: {path}")
    return MediaInfo(float(data["format"]["duration"]),
                     video["width"], video["height"],
                     Fraction(video["avg_frame_rate"]),
                     any(s["codec_type"] == "audio" for s in streams))


def check_output(output, *inputs):
    """Refuses to replace one of the files being read."""
    for path in inputs:
        if Path(output).resolve() == Path(path).resolve():
            raise ScriptError(f"refusing to overwrite input file {path}")


def encode(args, output):
    """Runs ffmpeg; `output` is only replaced once encoding has succeeded."""
    output = Path(output)
    partial = output.with_name(f".{output.stem}.partial{output.suffix}")
    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-v", "error", "-stats", "-nostdin", "-y",
             *args, *ENCODING, file_url(partial)])
        if result.returncode:
            raise ScriptError(f"ffmpeg failed while writing {output}")
        os.replace(partial, output)
    finally:
        partial.unlink(missing_ok=True)
