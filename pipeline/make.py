"""Cuts a recording and adds captions in one go."""
import argparse
import sys

from pipeline.caption import add_captions
from pipeline.media import check_output
from pipeline.stage import stage
from pipeline.timeline import (ScriptError, check_within, format_time,
                               parse_captions, parse_cuts)

STAGED = "staged.mp4"


def make(recording, cuts_path, captions_path, output):
    check_output(STAGED, recording, cuts_path, captions_path)
    check_output(output, recording, cuts_path, captions_path, STAGED)
    # Cutting is slow, so find caption mistakes first.
    length = sum(cut.end - cut.start for cut in parse_cuts(cuts_path))
    check_within(parse_captions(captions_path), length, captions_path)
    cuts, length = stage(recording, cuts_path, STAGED)
    return cuts, add_captions(STAGED, captions_path, output), length


def main():
    parser = argparse.ArgumentParser(prog="make-video.sh", description=__doc__)
    parser.add_argument("recording")
    parser.add_argument("cuts", help="time ranges in the recording")
    parser.add_argument("captions", help="captions, timed against the cut video")
    parser.add_argument("output", nargs="?", default="final.mp4")
    args = parser.parse_args()
    try:
        cuts, captions, length = make(args.recording, args.cuts, args.captions,
                                      args.output)
    except ScriptError as error:
        sys.exit(f"error: {error}")
    print(f"{args.output}: {cuts} cut(s), {captions} caption(s), {format_time(length)}")


if __name__ == "__main__":
    main()
