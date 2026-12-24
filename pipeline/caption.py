"""Adds timed captions to a staged video."""
import argparse
import math
import sys

from PIL import Image

from pipeline.media import check_output, encode, file_url, probe
from pipeline.render import layout
from pipeline.timeline import ScriptError, check_within, parse_captions


def caption_frames(placed, info):
    """Yields transparent RGBA frames, up to the end of the last caption."""
    last = min(info.duration, max(caption.end for caption, _ in placed))
    previous, data = None, b""
    for number in range(math.ceil(last * info.fps)):
        time = number / info.fps
        visible = [i for i, (caption, _) in enumerate(placed)
                   if caption.start <= time < caption.end]
        if visible != previous:
            frame = Image.new("RGBA", (info.width, info.height), (0, 0, 0, 0))
            for i in visible:
                sprite = placed[i][1]
                frame.alpha_composite(sprite.image, (sprite.x, sprite.y))
            previous, data = visible, frame.tobytes()
        yield data


def add_captions(source, captions_path, output):
    check_output(output, source, captions_path)
    captions = parse_captions(captions_path)
    info = probe(source)
    check_within(captions, info.duration, captions_path)
    placed = []
    for caption in captions:
        try:
            placed.append((caption, layout(caption, info.width, info.height)))
        except ScriptError as error:
            raise ScriptError(f"{captions_path}:{caption.line}: {error}") from None
    encode(["-i", file_url(source),
            "-f", "rawvideo", "-pix_fmt", "rgba", "-r", str(info.fps),
            "-s", f"{info.width}x{info.height}", "-i", "pipe:0",
            "-filter_complex", "[0:v:0][1:v]overlay=eof_action=pass[v]",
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
