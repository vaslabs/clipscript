"""Makes parts exactly as long as they should be, so that joining many stays exact.

Recordings round their timestamps, often to milliseconds. Joined as they are, those
errors add up: the picture moves later with each part, and frames get doubled.
"""


def frame_counts(lengths, fps):
    """How many frames each part gets, so that the total never drifts."""
    counts, length = [], 0
    for part in lengths:
        length += part
        counts.append(max(1, round(length * fps) - sum(counts)))
    return counts


def exact_picture(count, fps):
    """A filter that gives a part exactly `count` evenly timed frames."""
    # The small shift (in microseconds) keeps rounded timestamps away from the point
    # halfway between two frames, where they would go either way.
    return (f"settb=AVTB,setpts=PTS-833,fps={fps}:start_time=0,"
            f"tpad=stop_mode=clone:stop_duration=1,trim=end_frame={count}")


def exact_sound(count, fps):
    """A filter that makes a part's sound last exactly as long as its picture."""
    return f"aresample=async=1:first_pts=0,apad,atrim=end={float(count / fps):.6f}"


def join_filters(count):
    """Picture and sound are joined apart, so that neither can delay the other."""
    return f"concat=n={count}:v=1:a=0", f"concat=n={count}:v=0:a=1"
