"""The simplest kind of extension: one ffmpeg filter."""
from advanced.extension import Range, Video, extension, filtered


@extension(
    usage="(black-and-white video [01:10 01:12]), where the time may be left out",
    about="Takes the color out of the picture. Without a time it is for the whole video.",
    example="(-> rec (cut [00:01 00:03]) black-and-white)",
    uses=[])
def black_and_white(call):
    video, when = call.take(Video, Range, optional=1)
    when = when and call.during(video, call.args[1])
    return filtered(video, picture="hue=s=0", steady=True, when=when)
