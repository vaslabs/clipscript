"""Draws the frames of one caption, only for as long as it is on screen."""
from dataclasses import dataclass

from PIL import Image

from advanced.video import Text, Video
from pipeline.animate import state
from pipeline.caption import compose, frame_at


@dataclass(frozen=True)
class Layer:
    """A stream of transparent frames to put over `video`."""
    video: Video
    text: Text

    @property
    def first(self):
        return frame_at(self.text.start, self.video.fps)

    def frames(self):
        text, fps = self.text, self.video.fps
        size = self.video.width, self.video.height
        last = max(self.first + 1, frame_at(text.start + text.length, fps))
        previous, data = None, b""
        for number in range(self.first, last):
            elapsed = max(0, float(number / fps) - text.start)
            how = state(text.caption.animation, elapsed, text.length,
                        len(text.caption.text))
            if how != previous:
                previous, data = how, compose([(text.sprite, how)], size).tobytes()
            yield data
        if last < frame_at(self.video.length, fps):
            # The last frame is held, so take the text away again.
            yield Image.new("RGBA", size, (0, 0, 0, 0)).tobytes()
