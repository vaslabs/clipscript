"""Adds timed captions to a staged video."""
import argparse
import math
import sys

from PIL import Image

from pipeline.animate import state
from pipeline.media import check_output, encode, file_url, probe
from pipeline.render import layout
from pipeline.timeline import ScriptError, check_within, parse_captions

# Holds the last caption frame. Dropping it instead ("pass") loses the caption
# on the final frame of the video.
OVERLAY = "overlay=eof_action=repeat"


def frame_at(seconds, fps):
    """The first frame at or after a time."""
    # Rounded first, so 14.9999999 and 15.0000001 both mean frame 15.
    return math.ceil(round(float(seconds * fps), 3))


def frame_timing(fps, first=0):
    """A filter that times caption frames, starting at frame `first`.

    They go half a frame early, so that rounded timestamps in the recording
    can't make a frame miss its caption frame and show the one before.
    """
    return f"settb={1 / fps / 2},setpts=max(0\\,(N+{first})*2-1)"


def compose(sprites, size):
    """Draws (sprite, state) pairs onto one transparent frame."""
    frame = Image.new("RGBA", size, (0, 0, 0, 0))
    for sprite, how in sprites:
        image = sprite.image if how.reveal == 1 else sprite.revealed(how.reveal)
        x = sprite.x + how.dx * size[0]
        y = sprite.y + how.dy * size[1]
        if how.scale != 1:
            scaled = [round(side * how.scale) for side in image.size]
            if min(scaled) < 1:
                continue
            x += (image.width - scaled[0]) / 2
            y += (image.height - scaled[1]) / 2
            image = image.resize(scaled, Image.Resampling.BICUBIC)
        if how.alpha != 1:
            image = image.copy()
            image.putalpha(image.getchannel("A").point(lambda a: a * how.alpha))
        x, y = round(x), round(y)
        # Moving text may be partly or fully outside the frame.
        inside = (max(0, -x), max(0, -y),
                  min(image.width, size[0] - x), min(image.height, size[1] - y))
        if inside[0] < inside[2] and inside[1] < inside[3]:
            frame.alpha_composite(image.crop(inside), (max(0, x), max(0, y)))
    return frame


def caption_frames(placed, info):
    """Yields transparent RGBA frames, ending with a blank one after the last
    caption, or with the end of the video if that comes first."""
    size = info.width, info.height
    spans = [(frame_at(caption.start, info.fps), frame_at(caption.end, info.fps))
             for caption, _ in placed]
    total = frame_at(info.duration, info.fps)
    previous, data = None, b""
    for number in range(min(total, max(end for _, end in spans) + 1)):
        time = number / info.fps
        visible = [(i, state(caption.animation, max(0, float(time) - caption.start),
                             caption.end - caption.start, len(caption.text)))
                   for i, (caption, _) in enumerate(placed)
                   if spans[i][0] <= number < spans[i][1]]
        if visible != previous:
            frame = compose([(placed[i][1], how) for i, how in visible], size)
            previous, data = visible, frame.tobytes()
        yield data


def place(captions, info, path):
    """Pairs each caption with its drawn text."""
    placed = []
    for caption in captions:
        try:
            placed.append((caption, layout(caption, info.width, info.height)))
        except ScriptError as error:
            raise ScriptError(f"{path}:{caption.line}: {error}") from None
    return placed


def frames_input(info):
    """ffmpeg arguments for reading caption_frames from standard input."""
    return ["-f", "rawvideo", "-pix_fmt", "rgba", "-r", str(info.fps),
            "-s", f"{info.width}x{info.height}", "-i", "pipe:0"]


def add_captions(source, captions_path, output):
    check_output(output, source, captions_path)
    captions = parse_captions(captions_path)
    info = probe(source)
    check_within(captions, info.duration, captions_path)
    placed = place(captions, info, captions_path)
    encode(["-i", file_url(source), *frames_input(info),
            "-filter_complex", f"[1:v]{frame_timing(info.fps)}[text];[0:v:0][text]{OVERLAY}[v]",
            "-map", "[v]", "-map", "0:a:0?"],
           output, caption_frames(placed, info))
    return len(captions)


def main():
    parser = argparse.ArgumentParser(prog="caption.sh", description=__doc__)
    parser.add_argument("video", help="the staged video")
    parser.add_argument("captions", help="text file with one caption per line")
    parser.add_argument("output", nargs="?", default="final.mp4")
    args = parser.parse_args()
    try:
        count = add_captions(args.video, args.captions, args.output)
    except ScriptError as error:
        sys.exit(f"error: {error}")
    print(f"{args.output}: {count} caption(s)")


if __name__ == "__main__":
    main()
