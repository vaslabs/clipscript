"""Talking to ffprobe and ffmpeg."""
import json
import os
import re
import subprocess
import sys
import threading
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
    origin: float = 0       # the file's own time at which it starts
    adjust: str = ""        # filters that give its picture this size, ending in a comma
    layout: str = "stereo"  # of its sound


def describe(video):
    """The facts about anything with a size, rate, duration and sound."""
    sound = "with sound" if video.has_audio else "no sound"
    return (f"{video.width}x{video.height}, {float(video.fps):.4g} fps, "
            f"{show_time(video.duration)}, {sound}")


def file_url(path):
    """Stops ffmpeg reading a colon in a file name as a protocol."""
    return f"file:{path}"


def _ffprobe(path, *args):
    result = subprocess.run(["ffprobe", "-v", "error", "-of", "json", *args, file_url(path)],
                            capture_output=True, text=True)
    if result.returncode:
        raise ScriptError(f"cannot read video {path}: {result.stderr.strip()}")
    return json.loads(result.stdout)


def _fraction(text):
    """A ratio as ffprobe writes it, such as 30/1 or 4:3, or 0 if it isn't known."""
    top, _, bottom = (text or "0").replace(":", "/").partition("/")
    return Fraction(int(top), int(bottom or 1)) if top.isdigit() and bottom != "0" else Fraction(0)


def _end(path):
    """Where a file ends that doesn't say so itself, as those from browsers."""
    packets = _ffprobe(path, "-show_entries", "packet=pts_time,duration_time").get("packets", [])
    return max((float(p["pts_time"]) + float(p.get("duration_time", 0))
                for p in packets if "pts_time" in p), default=0)


USUAL_RATES = [[Fraction(24), Fraction(24000, 1001)], [Fraction(25)],
               [Fraction(30), Fraction(30000, 1001)], [Fraction(50)],
               [Fraction(60), Fraction(60000, 1001)], [Fraction(90)], [Fraction(100)],
               [Fraction(120), Fraction(120000, 1001)], [Fraction(240), Fraction(240000, 1001)]]


def usual_rate(times, average, guess):
    """The frame rate that pictures shown at these times were made for.

    Recorders leave out frames, which makes the average too low.
    `guess` is ffmpeg's: the lowest rate at which no two of them fall together.
    """
    gaps = sorted(late - early for early, late in zip(times, times[1:]) if late > early)
    if not gaps:
        return average or guess
    # Many files round times to milliseconds.
    if average and all(abs(gap - 1 / average) < 0.0012 for gap in gaps):
        return average
    for rates in USUAL_RATES:
        errors = []
        for rate in rates:
            places = [float((time - times[0]) * rate) for time in times]
            off = sorted(abs(place - round(place)) / float(rate) for place in places)
            if off[int(len(off) * 0.95)] < 0.0015 and gaps[0] > 0.75 / rate:
                errors.append((sum(off), rate))
        if errors:
            return min(errors)[1]
    # Phones are a few milliseconds early or late. Most gaps are still of one frame.
    usual = gaps[len(gaps) // 10]
    near = [gap for gap in gaps if gap < 1.5 * usual]
    typical = sum(near) / len(near)
    if len(near) > 0.6 * len(gaps) and near[-1] - near[0] < 0.4 * typical:
        rate = min((r for rates in USUAL_RATES for r in rates),
                   key=lambda r: abs(float(r) * typical - 1))
        if abs(float(rate) * typical - 1) < 0.03:
            return rate
    if guess and guess <= 240:
        return max(guess, average)
    return average or Fraction(round(1 / typical))


def probe(path):
    if not Path(path).is_file():
        raise ScriptError(f"video not found: {path}")
    data = _ffprobe(path, "-show_entries",
                    "format=duration,start_time:stream=index,codec_type,width,height,"
                    "avg_frame_rate,r_frame_rate,sample_aspect_ratio,channels,channel_layout:"
                    "stream_side_data=rotation:stream_disposition=attached_pic")
    streams = data.get("streams", [])
    # A cover picture inside a music file isn't a video.
    video = next((s for s in streams if s["codec_type"] == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    if video is None or not video.get("width"):
        raise ScriptError(f"not a usable video: {path}")
    origin = float(data["format"].get("start_time", 0))
    duration = float(data["format"].get("duration", 0)) or _end(path) - origin
    beginning = _ffprobe(path, "-select_streams", str(video["index"]), "-show_entries",
                         "packet=pts_time", "-read_intervals", "%+10").get("packets", [])
    times = sorted(float(p["pts_time"]) for p in beginning if "pts_time" in p)
    fps = usual_rate(times, _fraction(video["avg_frame_rate"]), _fraction(video["r_frame_rate"]))
    if duration <= 0 or not fps:
        raise ScriptError(f"not a usable video: {path}")

    # The size it is shown in: pixels may not be square, and phones store upright
    # pictures lying down. ffmpeg turns those by itself.
    shape = _fraction(video.get("sample_aspect_ratio")) or 1
    width, height = round(video["width"] * shape), video["height"]
    turned = any(round(float(d.get("rotation", 0))) % 180 for d in video.get("side_data_list", []))
    if turned:
        width, height = height, width
    # Video formats store color for pairs of pixels.
    even = max(2, width // 2 * 2), max(2, height // 2 * 2)
    adjust = ""
    if shape != 1:
        adjust = f"scale={even[0]}:{even[1]},setsar=1,"
    elif even != (width, height):
        adjust = f"crop={even[0]}:{even[1]}:0:0,"
    sound = next((s for s in streams if s["codec_type"] == "audio"), None)
    layout = "stereo"
    if sound:
        layout = sound.get("channel_layout") or ("mono" if sound.get("channels") == 1 else "stereo")
    return MediaInfo(duration, *even, fps, sound is not None, origin, adjust, layout)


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


# What ffmpeg says when stored pictures or sounds make no sense. It goes on regardless.
DAMAGE = re.compile(rb"^\[(in#|matroska,webm|mov,mp4)|error while decoding|"
                    rb"Error submitting packet to decoder|Error splitting the input into NAL|"
                    rb"Invalid NAL unit size|decode of .* failed|corrupt", re.IGNORECASE)


def _pass_on(messages, damage):
    """Shows ffmpeg's messages, but keeps those about damaged recordings in a list."""
    rest = b""
    while chunk := os.read(messages.fileno(), 65536):
        *lines, rest = re.split(rb"(?<=[\r\n])", rest + chunk)
        for line in lines:
            if DAMAGE.search(line):
                damage.append(line)
            elif not damage or line.endswith(b"\r"):  # what follows damage is about it too
                sys.stderr.buffer.write(line)
        sys.stderr.flush()
    sys.stderr.buffer.write(rest)
    sys.stderr.flush()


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
        stderr=subprocess.PIPE, pass_fds=pass_fds)
    damage = []
    messages = threading.Thread(target=_pass_on, args=(process.stderr, damage), daemon=True)
    messages.start()
    try:
        try:
            for frame in frames:
                process.stdin.write(frame)
            process.stdin.close()
        except BrokenPipeError:
            pass  # ffmpeg stopped reading; its exit status says why
        failed = process.wait()
        messages.join()
        if failed:
            sys.stderr.buffer.write(b"".join(damage[:3]))
            sys.stderr.flush()
            reason = ": a recording is damaged" if damage else ""
            raise ScriptError(f"ffmpeg failed while writing {output}{reason}")
        os.replace(partial, output)
        if damage:
            print(f"warning: a recording is damaged in a part that {output} uses. Pictures or "
                  "sound may be wrong or missing there, so watch it before you share it.",
                  file=sys.stderr)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        messages.join()
        process.stderr.close()
        partial.unlink(missing_ok=True)
