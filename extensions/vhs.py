"""The look of a home video tape: smeared color, soft lines, grain, a torn bottom edge."""
from advanced.extension import Range, Video, extension, filtered


@extension(
    usage="(vhs video 0.5 [01:10 01:12]), where the strength and the time may be left out",
    about="Makes the picture look like an old video tape. The strength goes from 0 to 1, "
          "and is 0.5 if left out. Without a time it is for the whole video. Use it "
          "before text to keep the text sharp.",
    example="(-> rec (cut [00:01 00:03]) (vhs 0.7))",
    uses=[])
def vhs(call):
    video, given, time = call.take(Video, options=(float, Range))
    strength = given.value if given else 0.5
    when = time and call.during(video, time)
    if not 0 <= strength <= 1:
        raise call.error("the strength must be between 0 and 1", given)
    unit = min(video.width, video.height) / 360  # so that it looks the same at every size
    lag = max(1, round((1 + 5 * strength) * unit))
    line = max(3, round(3 * unit))
    strip = max(4, round((4 + 8 * strength) * unit))
    tear = (6 + 24 * strength) * unit

    def picture(graph, label, video):
        # Tape keeps far less detail in color than in brightness, and color comes late.
        tape = graph.add([label], (
            "format=yuv444p,"
            f"gblur=sigma={(0.3 + 0.9 * strength) * unit:.2f}:sigmaV=0.1:planes=1,"
            f"gblur=sigma={(1.5 + 4 * strength) * unit:.2f}:sigmaV={0.8 * unit:.2f}:planes=6,"
            f"chromashift=cbh={lag}:crh={lag}:edge=smear,"
            f"curves=all='0/{0.1 * strength:.3f} 1/{1 - 0.08 * strength:.3f}',"
            f"format=yuv444p,noise=c0s={round(4 + 22 * strength)}:c0f=t,"
            f"drawgrid=x=-1:y=0:w=2*iw:h={line}:t={max(1, line // 3)}"
            f":c=black@{0.06 + 0.2 * strength:.2f}"))
        # The bottom lines are torn sideways, differently in every frame.
        whole, copy = graph.add([tape], "split", outputs=2)
        torn = graph.add([copy], f"crop=iw:{strip}:0:ih-{strip},noise=c0s=50:c0f=t")
        return graph.add([whole, torn],
                         f"overlay=x='{tear:.1f}*(0.5+0.5*random(0))':y=H-h:format=yuv444")

    return filtered(video, picture=picture, steady=True, when=when)
