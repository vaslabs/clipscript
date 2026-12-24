"""Cuts time ranges out of a recording and joins them into one video."""
import argparse
import sys

from pipeline.join import exact_picture, exact_sound, frame_counts, join_filters
from pipeline.media import check_output, encode, file_url, probe
from pipeline.timeline import ScriptError, check_within, format_time, parse_cuts


def cut_and_join(source, cuts, info):
    """Returns ffmpeg inputs, and a filter graph that joins them as [v] and [a]."""
    # Opening the source once per cut lets ffmpeg jump straight to each one
    # instead of decoding a long recording from the beginning.
    inputs = []
    for cut in cuts:
        inputs += ["-ss", f"{cut.start:.6f}", "-t", f"{cut.end - cut.start:.6f}",
                   "-i", file_url(source)]
    counts = frame_counts([cut.end - cut.start for cut in cuts], info.fps)
    filters = []
    for kind, exact, join in zip("va" if info.has_audio else "v",
                                 (exact_picture, exact_sound), join_filters(len(cuts))):
        filters += [f"[{i}:{kind}:0]{exact(count, info.fps)}[{kind}{i}]"
                    for i, count in enumerate(counts)]
        pads = "".join(f"[{kind}{i}]" for i in range(len(cuts)))
        filters.append(f"{pads}{join}[{kind}]")
    return inputs, ";".join(filters)


def total_length(cuts):
    return sum(cut.end - cut.start for cut in cuts)


def stage(source, cuts_path, output):
    check_output(output, source, cuts_path)
    cuts = parse_cuts(cuts_path)
    info = probe(source)
    check_within(cuts, info.duration, cuts_path)
    inputs, graph = cut_and_join(source, cuts, info)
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
