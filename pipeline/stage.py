"""Cuts time ranges out of a recording and joins them into one video."""
import argparse
import sys

from pipeline.media import check_output, encode, file_url, probe
from pipeline.timeline import ScriptError, check_within, format_time, parse_cuts


def cut_and_join(source, cuts, has_audio):
    """Returns ffmpeg inputs, and a filter graph that joins them as [v] and [a]."""
    # Opening the source once per cut lets ffmpeg jump straight to each one
    # instead of decoding a long recording from the beginning.
    inputs = []
    for cut in cuts:
        inputs += ["-ss", f"{cut.start:.6f}", "-t", f"{cut.end - cut.start:.6f}",
                   "-i", file_url(source)]
    pads = "".join(f"[{i}:v:0]" + (f"[{i}:a:0]" if has_audio else "")
                   for i in range(len(cuts)))
    audio = int(has_audio)
    graph = f"{pads}concat=n={len(cuts)}:v=1:a={audio}[v]" + "[a]" * audio
    return inputs, graph


def total_length(cuts):
    return sum(cut.end - cut.start for cut in cuts)


def stage(source, cuts_path, output):
    check_output(output, source, cuts_path)
    cuts = parse_cuts(cuts_path)
    info = probe(source)
    check_within(cuts, info.duration, cuts_path)
    inputs, graph = cut_and_join(source, cuts, info.has_audio)
    audio = ["-map", "[a]"] if info.has_audio else []
    encode([*inputs, "-filter_complex", graph, "-map", "[v]", *audio], output)
    return len(cuts), total_length(cuts)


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
