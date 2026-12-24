"""Cuts time ranges out of a recording and joins them into one video."""
import argparse
import sys

from pipeline.media import check_output, encode, file_url, probe
from pipeline.timeline import ScriptError, check_within, format_time, parse_cuts


def stage(source, cuts_path, output):
    check_output(output, source, cuts_path)
    cuts = parse_cuts(cuts_path)
    info = probe(source)
    check_within(cuts, info.duration, cuts_path)

    # Opening the source once per cut lets ffmpeg jump straight to each one
    # instead of decoding a long recording from the beginning.
    args = []
    for cut in cuts:
        args += ["-ss", f"{cut.start:.6f}", "-t", f"{cut.end - cut.start:.6f}",
                 "-i", file_url(source)]
    pads = "".join(f"[{i}:v:0]" + (f"[{i}:a:0]" if info.has_audio else "")
                   for i in range(len(cuts)))
    audio = int(info.has_audio)
    graph = f"{pads}concat=n={len(cuts)}:v=1:a={audio}[v]" + "[a]" * audio
    args += ["-filter_complex", graph, "-map", "[v]"]
    if audio:
        args += ["-map", "[a]"]
    encode(args, output)
    return len(cuts), sum(cut.end - cut.start for cut in cuts)


def main():
    parser = argparse.ArgumentParser(prog="stage.sh", description=__doc__)
    parser.add_argument("recording")
    parser.add_argument("cuts", help="text file with one [MM:SS-MM:SS] per line")
    parser.add_argument("output", nargs="?", default="staged.mp4")
    args = parser.parse_args()
    try:
        count, length = stage(args.recording, args.cuts, args.output)
    except ScriptError as error:
        sys.exit(f"error: {error}")
    print(f"{args.output}: {count} cut(s), {format_time(length)}")


if __name__ == "__main__":
    main()
