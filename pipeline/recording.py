"""Opens part of a recording so that every kind of recording behaves alike.

Phones and screen recorders leave out frames when nothing moves, sound may start late
or stop early, and pictures may be stored in another shape than they are shown in.
"""
import json
import subprocess
from dataclasses import dataclass

from pipeline.join import frame_at
from pipeline.media import MediaInfo, file_url
from pipeline.timeline import ScriptError

# Shorter bits of sound at the edge of a cut can vanish in decoding.
SHORTEST_SOUND = 0.01


@dataclass(frozen=True)
class Piece:
    """What ffmpeg needs to read one part of a recording."""
    args: list          # opens it as one input
    picture: str        # filters for its picture, ending in a comma, or nothing
    sound: str | None   # the same for its sound; None if it has none in this part

    def pictures_from(self, index):
        return f"[{index}:v:0]{self.picture}"

    def sound_from(self, index, info):
        if self.sound is None:
            return f"anullsrc=r=48000:cl={info.layout},"
        return f"[{index}:a:0]{self.sound}"


def _packets(path, start, end):
    """Times of the stored pictures and sounds, from the last full picture before `start`."""
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-of", "json", "-show_entries",
         "packet=codec_type,pts_time,duration_time",
         "-read_intervals", f"{start:.6f}%{end:.6f}", file_url(path)],
        capture_output=True, text=True)
    if result.returncode:
        raise ScriptError(f"cannot read video {path}: {result.stderr.strip()}")
    pictures, sounds = [], []
    for packet in json.loads(result.stdout).get("packets", []):
        if "pts_time" not in packet:
            continue
        time = float(packet["pts_time"])
        if packet["codec_type"] == "video":
            pictures.append(time)
        elif packet["codec_type"] == "audio":
            sounds.append((time, time + float(packet.get("duration_time", 0))))
    return sorted(pictures), sounds


def open_piece(path, info: MediaInfo, start, length):
    end, frame = start + length, float(1 / info.fps)
    # A little further, as pictures aren't stored in the order they are shown in.
    pictures, sounds = _packets(path, start + info.origin, end + info.origin + 0.5)
    pictures = [time - info.origin for time in pictures]
    before = [time for time in pictures if time < start]
    shown = [time for time in pictures if start <= time < end]

    # The picture that is still showing when the cut starts, if no new one comes at once.
    lead = 0
    if before and (not shown or shown[0] - start > frame + 0.002):
        lead = start - before[-1] + 0.001
    moments = [start, *shown, end]
    uneven = lead or any(late - early > 1.5 * frame
                         for early, late in zip(moments, moments[1:]))
    # Several pictures for one frame, as in recordings with a varying rate.
    uneven = uneven or len(shown) > length / frame + 2

    seek = max(0, start - lead)
    lead = start - seek
    picture = info.adjust
    if uneven:
        # The small shift is the one in join.exact_picture.
        picture += (f"settb=AVTB,setpts=PTS-{lead:.6f}/TB-833,fps={info.fps}:start_time=0,"
                    f"tpad=stop_mode=clone:stop_duration={length + 1:.6f},"
                    f"trim=end_frame={max(1, frame_at(length, info.fps))},")
    sound = None
    if any(min(last - info.origin, end) - max(first - info.origin, start) > SHORTEST_SOUND
           for first, last in sounds):
        sound = f"atrim=start={lead:.6f},asetpts=PTS-{lead:.6f}/TB," if lead else ""
    args = ["-ss", f"{seek:.6f}", "-t", f"{length + lead:.6f}", "-i", file_url(path)]
    return Piece(args, picture, sound)
