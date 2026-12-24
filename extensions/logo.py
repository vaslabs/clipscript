"""An extension with options and a file of its own."""
from advanced.extension import Keyword, Video, extension, file_url, filtered, videos

SHARES = {"top": 0, "left": 0, "center": 0.5, "bottom": 1, "right": 1}


@extension(
    usage='(logo video "logo.png" 0.15 :top-right), where only the file is required',
    about="Shows a picture on top of the whole video. The number is its width as a "
          "share of the video's, from 0.01 to 1.",
    example='(-> rec (cut [00:01 00:03]) (logo "picture.png" 0.2 :bottom-right))',
    uses=[])
def logo(call):
    video, _, size, position = call.take(Video, str, options=(float, Keyword))
    path = call.file(1)
    share = size.value if size else 0.15
    if not 0.01 <= share <= 1:
        raise call.error("the size must be between 0.01 and 1", size)
    vertical, horizontal = call.position(position) if position else ("top", "right")

    side = round(video.width * 0.04)
    top, bottom = videos.margins_y(video) or (side, side)
    x = f"{side}+(W-w-{2 * side})*{SHARES[horizontal]}"
    y = f"{top}+(H-h-{top + bottom})*{SHARES[vertical]}"
    if vertical == "center":
        y = "(H-h)/2"

    def picture(graph, label, video):
        image = graph.input("-i", file_url(path))
        scaled = graph.add([f"{image}:v:0"],
                           f"format=rgba,scale={max(2, round(video.width * share))}:-1")
        return graph.add([label, scaled], f"overlay={x}:{y}")

    return filtered(video, picture=picture, steady=True)
