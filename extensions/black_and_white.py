"""The simplest kind of extension: one ffmpeg filter."""
from advanced.extension import Video, extension, filtered


@extension(
    usage="(black-and-white video)",
    about="Takes the color out of the picture.",
    example="(-> rec (cut [00:01 00:03]) black-and-white)",
    uses=[])
def black_and_white(call):
    (video,) = call.take(Video)
    return filtered(video, picture="hue=s=0", steady=True)
