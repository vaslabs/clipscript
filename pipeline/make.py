"""Cuts a recording and adds captions in one go."""
import argparse
import sys
from dataclasses import replace

from pipeline.caption import (OVERLAY, caption_frames, frame_timing, frames_input,
                              place)
from pipeline.media import check_output, encode, probe
from pipeline.stage import cut_and_join, total_length
from pipeline.timeline import ScriptError, check_within, format_time, parse_clip


def make(recording, clip_path, output):
    check_output(output, recording, clip_path)
    cuts, captions = parse_clip(clip_path)
    info = probe(recording)
    check_within(cuts, info.duration, clip_path)
    placed = place(captions, info, clip_path)

    args, graph = cut_and_join(recording, cuts, info.has_audio)
    picture, frames = "[v]", ()
    if placed:
        args += frames_input(info)
        graph += (f";[{len(cuts)}:v]{frame_timing(info.fps)}[text]"
                  f";[v][text]{OVERLAY}[captioned]")
        picture = "[captioned]"
        frames = caption_frames(placed, replace(info, duration=total_length(cuts)))
    args += ["-filter_complex", graph, "-map", picture]
    if info.has_audio:
        args += ["-map", "[a]"]
    encode(args, output, frames)
    return len(cuts), len(captions), total_length(cuts)


def main():
    parser = argparse.ArgumentParser(prog="make-video.sh", description=__doc__)
    parser.add_argument("recording")
    parser.add_argument("clip", help="text file with cuts, and captions below them")
    parser.add_argument("output", nargs="?", default="final.mp4")
    args = parser.parse_args()
    try:
        cuts, captions, length = make(args.recording, args.clip, args.output)
    except ScriptError as error:
        sys.exit(f"error: {error}")
    print(f"{args.output}: {cuts} cut(s), {captions} caption(s), {format_time(length)}")


if __name__ == "__main__":
    main()
