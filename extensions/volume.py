"""An extension that changes the sound."""
from advanced.extension import Video, extension, filtered


@extension(
    usage="(volume video 2)",
    about="Makes all the sound so far louder or quieter: 0.5 is half, 2 is double, up "
          "to 10. Loud moments are held back rather than distorted.",
    example="(-> rec (cut [00:01 00:03]) (volume 2))",
    uses=[])
def volume(call):
    video, amount = call.take(Video, float)
    if not 0 <= amount <= 10:
        raise call.error("the volume must be between 0 and 10", call.args[1])
    sound = f"volume={amount}"
    if amount > 1:
        sound += ",alimiter=limit=0.95:level=0:latency=1"
    return filtered(video, sound=sound, steady=True)
