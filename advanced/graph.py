"""Turns a video value into the inputs and filters of one ffmpeg command."""
from advanced.video import Join, Source, Trim
from pipeline.media import file_url


class Graph:
    def __init__(self):
        self.inputs = []
        self._input_count = 0
        self._filters = []
        self._labels = 0

    def text(self):
        return ";".join(self._filters)

    def add(self, sources, filters, outputs=1):
        """Appends a filter chain and returns the new label(s) it produces."""
        labels = [f"s{self._labels + i}" for i in range(outputs)]
        self._labels += outputs
        self._filters.append("".join(f"[{s}]" for s in sources) + filters
                             + "".join(f"[{label}]" for label in labels))
        return labels if outputs > 1 else labels[0]

    def visit(self, video):
        """Returns the labels of the video's picture and sound (or None)."""
        return {Source: self._source, Trim: self._trim,
                Join: self._join}[type(video.made_by)](video, video.made_by)

    def _source(self, video, source):
        # Every use opens the recording again: sharing one input between uses
        # would make ffmpeg hold everything between them in memory.
        self.inputs += ["-ss", f"{source.start:.6f}", "-t", f"{source.length:.6f}",
                        "-i", file_url(source.path)]
        index = self._input_count
        self._input_count += 1
        return f"{index}:v:0", f"{index}:a:0" if video.has_audio else None

    def _trim(self, video, trim):
        picture, sound = self.visit(trim.video)
        # Half a frame early, so rounded timestamps can't fall on the wrong side.
        half = float(1 / video.fps / 2)
        start, end = trim.start, trim.start + trim.length
        picture = self.add([picture], f"trim=start={max(0, start - half):.6f}:"
                                      f"end={end - half:.6f},setpts=PTS-STARTPTS")
        if sound:
            sound = self.add([sound], f"atrim=start={start:.6f}:end={end:.6f},"
                                      "asetpts=PTS-STARTPTS")
        return picture, sound

    def _join(self, video, join):
        shape = (video.width, video.height, video.fps)
        same = all((v.width, v.height, v.fps) == shape for v in join.videos)
        pads = []
        for part in join.videos:
            picture, sound = self.visit(part)
            if not same:
                w, h = video.width, video.height
                picture = self.add(
                    [picture], f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
                               f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={video.fps}")
            pads.append(picture)
            if video.has_audio:
                pads.append(sound or self.add(
                    [], f"anullsrc=r=48000:cl=stereo,atrim=duration={part.length:.6f}"))
        concat = f"concat=n={len(join.videos)}:v=1:a={int(video.has_audio)}"
        if video.has_audio:
            return tuple(self.add(pads, concat, outputs=2))
        return self.add(pads, concat), None


def build(video):
    """Returns (inputs, filter graph, picture label, sound label or None)."""
    graph = Graph()
    picture, sound = graph.visit(video)
    # An input can't be mapped as if it were a filter result, so always end in one.
    picture = graph.add([picture], "null")
    sound = graph.add([sound], "anull") if sound else None
    return graph.inputs, graph.text(), picture, sound
