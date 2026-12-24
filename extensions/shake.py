"""Shakes the picture for a moment, as if the camera was hit."""
from advanced.extension import Range, ScriptError, Video, extension, filtered, videos

SIDEWAYS, UPWARDS = 11, 8  # swings per second; different, so it doesn't look like a circle


@extension(
    usage="(shake video [01:10 01:10.5] 0.03), where the strength may be left out",
    about="Shakes the picture during this time, hardest at the start and then calming "
          "down. The strength is a share of the picture's size, from 0.005 to 0.1. It "
          "zooms in slightly meanwhile, so no edges show. Use it before text to keep "
          "the text still.",
    example="(-> rec (cut [00:01 00:03]) (shake [00:01.5 00:02]))",
    uses=[])
def shake(call):
    video, wanted, strength = call.take(Video, Range, float, optional=1)
    strength = 0.03 if strength is None else strength
    if not 0.005 <= strength <= 0.1:
        raise call.error("the strength must be between 0.005 and 0.1", call.args[2])
    try:
        span = videos.inside(video, wanted)
    except ScriptError as error:
        raise call.error(str(error), call.args[1]) from None

    fps = float(video.fps)
    start = round(video.position(span.start) * fps)
    count = max(1, round(video.position(span.end) * fps) - start)
    first = start + 1  # `on` is the number of the frame, counted from 1
    # The force goes from 1 to 0 during the shake.
    force = f"between(on,{first},{first + count - 1})*(1-(on-{first})/{count})"
    seconds = f"(on-{first})/{fps:.6f}"
    # The picture is cut by as much as it swings, in its own shape.
    inset_x, inset_y = video.width * strength, video.height * strength
    swing = min(inset_x, inset_y)
    dx = f"{swing:.3f}*cos(2*PI*{SIDEWAYS}*{seconds})"
    dy = f"{swing:.3f}*cos(2*PI*{UPWARDS}*{seconds})"
    left, right = (f"{edge}+{force}*({inset}+{dx})" for edge, inset in
                   (("0", f"{inset_x:.3f}"), ("W", f"-{inset_x:.3f}")))
    top, bottom = (f"{edge}+{force}*({inset}+{dy})" for edge, inset in
                   (("0", f"{inset_y:.3f}"), ("H", f"-{inset_y:.3f}")))
    corners = ((left, top), (right, top), (left, bottom), (right, bottom))
    places = ":".join(f"x{i}='{x}':y{i}='{y}'" for i, (x, y) in enumerate(corners))
    return filtered(video, picture=f"fps={video.fps},perspective={places}:eval=frame")
