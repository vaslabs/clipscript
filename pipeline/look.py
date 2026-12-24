"""Makes one picture of stills from a video, each with its time above it.

Given a single time, it makes one still in the video's full size.
"""
import argparse
import io
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from pipeline.media import describe, file_url, probe
from pipeline.render import FONT
from pipeline.timeline import Range, ScriptError, check_within, parse_range, parse_time, show_time

COLUMNS = ROWS = 4
CELL = 384   # each still with its time fits in this, so a sheet is at most 1536 pixels
STRIP = 34   # for the time, above the still so that it never hides a corner of it


def still_times(start, end):
    """Evenly spread, beginning at the start, rounded down to hundredths."""
    count = COLUMNS * ROWS
    return [int((start + (end - start) * i / count) * 100) / 100 for i in range(count)]


def _still(path, time, size=f"scale={CELL}:{CELL - STRIP}:force_original_aspect_ratio=decrease"):
    # Jumping to each time keeps this quick, however long the recording is.
    result = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-ss", f"{time:.2f}", "-i", file_url(path),
         "-frames:v", "1", "-vf", size,
         "-f", "image2pipe", "-c:v", "png", "-"], capture_output=True)
    if result.returncode or not result.stdout:
        return None
    return Image.open(io.BytesIO(result.stdout)).convert("RGB")


def look(path, start, end, output):
    """Writes the sheet and returns the times on it."""
    times = still_times(start, end)
    with ThreadPoolExecutor(4) as pool:
        stills = list(pool.map(lambda time: _still(path, time), times))
    width, height = next((s.size for s in stills if s), (0, 0))
    if not width:
        raise ScriptError(f"could not read any picture from {path}")
    sheet = Image.new("RGB", (COLUMNS * width, ROWS * (height + STRIP)))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype(str(FONT), 22)
    for i, (time, still) in enumerate(zip(times, stills)):
        x, y = i % COLUMNS * width, i // COLUMNS * (height + STRIP)
        if still:
            sheet.paste(still, (x, y + STRIP))
        draw.text((x + 6, y + STRIP // 2), show_time(time), font=font, fill="white",
                  anchor="lm")
    sheet.save(output, quality=88)
    return times


def look_once(path, time, output):
    still = _still(path, time, "null")
    if not still:
        raise ScriptError(f"could not read a picture at {show_time(time)} from {path}")
    still.save(output, quality=92)


def main():
    parser = argparse.ArgumentParser(prog="look.sh", description=__doc__)
    parser.add_argument("video")
    parser.add_argument("part", nargs="?", help="only this part, such as 00:10-00:20, or one time, "
                             "such as 00:12.5, for a single full-size still")
    parser.add_argument("-o", "--output", default="look.jpg")
    args = parser.parse_args()
    try:
        if Path(args.output).suffix.lower() not in (".jpg", ".png"):
            raise ScriptError(f"the output must be a .jpg or .png file, not {args.output}")
        info = probe(args.video)
        if args.part and "-" not in args.part:
            time = parse_time(args.part.strip("[]"))
            if time >= info.duration:
                raise ScriptError(f"{show_time(time)} is past the end of {args.video}, "
                                  f"which is {show_time(info.duration)} long")
            look_once(args.video, time, args.output)
            print(f"{args.video}: {describe(info)}")
            print(f"{args.output} shows {show_time(time)}")
            return
        start, end = 0, info.duration
        if args.part:
            start, end = parse_range(f"[{args.part.strip('[]')}]")
            check_within([Range(start, end, 1)], info.duration, args.video)
        times = look(args.video, start, end, args.output)
    except ScriptError as error:
        sys.exit(f"error: {error}")
    print(f"{args.video}: {describe(info)}")
    print(f"{args.output} has stills at {' '.join(map(show_time, times))}")


if __name__ == "__main__":
    main()
