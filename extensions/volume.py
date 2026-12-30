"""An extension that changes the sound."""
from advanced.extension import Range, Video, extension, filtered, videos


@extension(
    usage="(volume video 2 [01:10 01:12]), where the time may be left out",
    about="Makes all the sound so far louder or quieter: 0.5 is half, 2 is double, up "
          "to 10. Loud moments are held back rather than distorted. Without a time it "
          "is for the whole video.",
    example="(-> rec (cut [00:01 00:03]) (volume 2))",
    uses=[])
def volume(call):
    video, amount, when = call.take(Video, float, Range, optional=1)
    if not 0 <= amount <= 10:
        raise call.error("the volume must be between 0 and 10", call.args[1])
    when = when and call.during(video, call.args[2])
    if when and not amount:
        return videos.mute(video, when)
    sound = f"volume={amount}"
    if amount > 1:
        sound += ",alimiter=limit=0.95:level=0:latency=1"
    return filtered(video, sound=sound, steady=True, when=when)
