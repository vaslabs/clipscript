"""Turns a video value into the inputs and filters of one ffmpeg command."""
import re
from pathlib import Path

from advanced.layers import Layer
from advanced.video import (Crop, Denoise, FadeOut, Filtered, Join, Music, Mute, Slow, Source,
                            Text, Trim, Vertical, Zoom)
from pipeline.caption import OVERLAY, frame_timing
from pipeline.join import (exact_picture, exact_sound, frame_at, frame_counts,
                           join_filters)
from pipeline.media import file_url
from pipeline.recording import open_piece
from pipeline.timeline import ScriptError

VOICE_MODEL = (Path(__file__).resolve().parent.parent
               / "assets/models/leavened-quisling.rnnn")
# Sound that changes for a part of the time does so over this many seconds before and
# after it, as a jump would click. The editor does the same, in web/src/render/sound.ts.
RAMP = 0.001


def filter_value(text):
    """Escapes a value twice, as ffmpeg reads it once per filter and once per graph."""
    once = re.sub(r"([\\':])", r"\\\1", str(text))
    return re.sub(r"([\\'\[\],;])", r"\\\1", once)


def _even(size):
    """Video formats store color for pairs of pixels, so sizes have to be even."""
    return max(2, 2 * round(size / 2))


def _crop(video, size, position):
    """A filter that keeps part of a picture, on the given side."""
    w, h = map(_even, size)
    share = {"top": 0, "left": 0, "center": 0.5, "bottom": 1, "right": 1}
    vertical, horizontal = (share[word] for word in position)
    return (f"crop={w}:{h}:{round((video.width - w) * horizontal)}:"
            f"{round((video.height - h) * vertical)}")



def _layout(video):
    """Which channels a video's sound has, such as mono or stereo."""
    made_by = video.made_by
    if isinstance(made_by, Source):
        return made_by.info.layout
    if isinstance(made_by, Music):
        return "stereo"
    if isinstance(made_by, Join):
        layouts = {_layout(part) for part in made_by.videos if part.has_audio}
        return layouts.pop() if len(layouts) == 1 else "stereo"
    return _layout(made_by.video)


# How each kind of noise reduction is done, and how many seconds it delays the
# sound at 48 kHz (measured). For afftdn, nr is how much to remove in dB, and nf
# is how loud the noise may be; its default of -50 leaves most hiss in place, and
# a higher one takes quiet details along with the noise.
DENOISERS = {"gentle": ("afftdn=nr=12:nf=-35", 0.025),
             "strong": ("afftdn=nr=24:nf=-25", 0.025),
             "voice": (f"arnndn=m={filter_value(VOICE_MODEL)}", 0.01)}


def _share(video, when, at_edges=0.5):
    """How much of a change is heard at `t`: 1 during this time, and 0 away from it.

    Half at the edges, so that two changes in a row don't add up there.
    """
    start, end = (video.position(time) for time in (when.start, when.end))
    return f"clip({at_edges}+min(t-{start:.6f},{end:.6f}-t)/{RAMP},0,1)"


def _frame_count(video):
    """How many frames the steps here make, or None if that is up to the recording."""
    made_by = video.made_by
    if isinstance(made_by, Source):
        return None
    if isinstance(made_by, Join):
        return sum(frame_counts([part.length for part in made_by.videos], video.fps))
    if isinstance(made_by, Slow):
        return frame_at(video.length, video.fps)
    count = _frame_count(made_by.video)
    if count is None or not isinstance(made_by, Trim):
        return count
    # Half a frame early, as in _trim.
    half = 1 / video.fps / 2
    first, end = (max(0, frame_at(time - half, video.fps))
                  for time in (made_by.start, made_by.start + made_by.length))
    return min(count, end) - first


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

    def input(self, *args):
        """Adds ffmpeg arguments that open one input, and returns its number."""
        self.inputs += args
        self._input_count += 1
        return self._input_count - 1

    def visit(self, video):
        """Returns the labels of the video's picture and sound (or None)."""
        draw = {Source: self._source, Trim: self._trim, Join: self._join,
                Text: self._text, Slow: self._slow, Zoom: self._zoom,
                Crop: self._cropped, Vertical: self._vertical,
                Mute: self._mute, Denoise: self._denoise,
                Music: self._music, FadeOut: self._fade_out,
                Filtered: self._filtered}
        return draw[type(video.made_by)](video, video.made_by)

    def _source(self, video, source):
        # Every use opens the recording again: sharing one input between uses
        # would make ffmpeg hold everything between them in memory.
        piece = open_piece(source.path, source.info, source.start, source.length)
        index = self.input(*piece.args)
        picture, sound = f"{index}:v:0", None
        if piece.picture:
            picture = self.add([picture], piece.picture.removesuffix(","))
        if video.has_audio and piece.sound is None:
            sound = self._silence(source.info.layout, source.length)
        elif video.has_audio:
            sound = f"{index}:a:0"
            if piece.sound:
                sound = self.add([sound], piece.sound.removesuffix(","))
        return picture, sound

    def _silence(self, layout, length):
        return self.add([], f"anullsrc=r=48000:cl={layout},atrim=end={length:.6f}")

    def _trim(self, video, trim):
        picture, sound = self.visit(trim.video)
        # Half a frame early, so rounded timestamps can't fall on the wrong side.
        half = float(1 / video.fps / 2)
        start, end = trim.start, trim.start + trim.length
        # Some versions of ffmpeg forget the frame rate after setpts, and then use 25.
        picture = self.add([picture], f"trim=start={max(0, start - half):.6f}:"
                                      f"end={end - half:.6f},setpts=PTS-STARTPTS,"
                                      f"fps={video.fps}")
        if sound:
            sound = self.add([sound], f"atrim=start={start:.6f}:end={end:.6f},"
                                      "asetpts=PTS-STARTPTS")
        return picture, sound

    def _slow(self, video, slow):
        picture, sound = self.visit(slow.video)
        before = slow.video
        retimed = f"(PTS-STARTPTS)/{slow.factor}"
        start, end = 0, before.length
        if slow.when:
            start, end = (before.position(time) for time in (slow.when.start, slow.when.end))
            retimed = (f"'st(0,PTS-STARTPTS);if(lt(ld(0),{start}/TB),ld(0),"
                       f"if(lt(ld(0),{end}/TB),{start}/TB+(ld(0)-{start}/TB)/{slow.factor},"
                       f"ld(0)+({end}-{start})*(1/{slow.factor}-1)/TB))'")
        # The last frame has to be held too, which fps alone may not do, so
        # hold it for longer than needed and then keep the exact frame count.
        picture = self.add(
            [picture], f"setpts={retimed},fps={video.fps},"
                       f"tpad=stop_mode=clone:stop_duration=1,"
                       f"trim=end_frame={frame_at(video.length, video.fps)}")
        if sound and not slow.when:
            sound = self._slower(sound, slow.factor, before.length, video.length)
        elif sound:
            pieces = [(first, last) for first, last in
                      ((0, start), (start, end), (end, before.length)) if last - first > 1e-6]
            copies = (self.add([sound], f"asplit={len(pieces)}", outputs=len(pieces))
                      if len(pieces) > 1 else [sound])
            done = []
            for copy, (first, last) in zip(copies, pieces):
                length = last - first
                copy = self.add([copy], f"atrim=start={first:.6f}:end={last:.6f},"
                                        "asetpts=PTS-STARTPTS")
                done.append(self._slower(copy, slow.factor, length, length / slow.factor)
                            if first == start else
                            self.add([copy], f"apad,atrim=end={length:.6f}"))
            sound = (self.add(done, f"concat=n={len(done)}:v=0:a=1")
                     if len(done) > 1 else done[0])
        return picture, sound

    def _slower(self, sound, factor, length, wanted):
        """Sound of this length, slowed to the wanted one without changing its pitch."""
        # atempo can't go below half speed in one go.
        tempos, left = [], factor
        while left < 0.5:
            tempos.append("atempo=0.5")
            left /= 0.5
        tempos.append(f"atempo={left:.6f}")
        # From a very short sound atempo makes nothing, and apad would then never end.
        longer = "apad=pad_dur=0.2," if length < 0.2 else ""
        return self.add([sound], f"{longer}{','.join(tempos)},apad,"
                                 f"atrim=end={wanted:.6f}")

    def _zoom(self, video, zoom):
        picture, sound = self.visit(zoom.video)
        size = video.width / zoom.amount, video.height / zoom.amount
        bigger = (f"{_crop(video, size, zoom.position)},"
                  f"scale={video.width}:{video.height},setsar=1")
        if not zoom.when:
            return self.add([picture], bigger), sound
        return self._picture_during(zoom.when, picture, video,
                                    lambda part: self.add([part], bigger)), sound

    def _picture_during(self, when, picture, video, change):
        """The picture, changed only during this time. `change` gets and returns a label."""
        first, last = (round(video.position(time) * video.fps)
                       for time in (when.start, when.end))
        # Evenly timed first, because the frames are counted.
        whole, part = self.add([picture], f"fps={video.fps},setsar=1,split", outputs=2)
        return self.add([whole, change(part)], "overlay=enable="
                                               f"'between(n,{first},{max(first, last - 1)})'")

    def _sound_during(self, when, sound, video, change):
        """The same for sound. What is before and after can't influence the change."""
        share = _share(video, when)
        whole, part = self.add([sound], "asplit", outputs=2)
        part = self.add([part], f"aeval='val(ch)*gt({share},0)':c=same")
        part = self.add([change(part)], f"aeval='val(ch)*{share}':c=same")
        whole = self.add([whole], f"aeval='val(ch)*(1-{share})':c=same")
        return self.add([whole, part], "amix=inputs=2:normalize=0")

    def _cropped(self, video, crop):
        picture, sound = self.visit(crop.video)
        return self.add([picture], f"crop={video.width}:{video.height}:{crop.x}:{crop.y}"), sound

    def _vertical(self, video, vertical):
        before = vertical.video
        picture, sound = self.visit(before)
        w, h = video.width, video.height
        # The largest part of the picture that has the new shape.
        fill = (min(before.width, before.height * w / h),
                min(before.height, before.width * h / w))
        if vertical.fit != "blur":
            return self.add([picture], f"{_crop(before, fill, vertical.fit)},"
                                       f"scale={w}:{h},setsar=1"), sound
        front, back = self.add([picture], "split", outputs=2)
        # Blurred while small, which looks the same and is much quicker.
        back = self.add([back], f"{_crop(before, fill, ('center', 'center'))},"
                                f"scale={w // 8}:{h // 8},gblur=sigma=5,"
                                f"scale={w}:{h},setsar=1,"
                                "colorchannelmixer=rr=0.6:gg=0.6:bb=0.6")
        whole = min(w / before.width, h / before.height)
        front = self.add([front], f"scale={_even(before.width * whole)}:"
                                  f"{_even(before.height * whole)},setsar=1")
        return self.add([back, front], "overlay=(W-w)/2:(H-h)/2"), sound

    def _filtered(self, video, filtered):
        when = filtered.when

        def change_picture(part):
            # Without this scale, which changes nothing, a filter that wants another
            # color format would have the frames outside of its time converted too.
            return change(self.add([part], "scale"), filtered.picture)

        def change(label, how):
            if not callable(how):
                return self.add([label], how)
            try:
                return how(self, label, filtered.video)
            except Exception as error:
                name = how.__module__.removeprefix("clipscript_extension_")
                raise ScriptError(f"the extension {name} failed: {error}") from None

        picture, sound = self.visit(filtered.video)
        if filtered.picture:
            picture = (self._picture_during(when, picture, video, change_picture) if when
                       else change(picture, filtered.picture))
        if filtered.sound and sound:
            sound = (self._sound_during(when, sound, video,
                                        lambda part: change(part, filtered.sound)) if when
                     else change(sound, filtered.sound))
        return picture, sound

    def _mute(self, video, mute):
        picture, sound = self.visit(mute.video)
        if sound and mute.when:
            # Silent up to the edges, so that nothing is heard between two in a row.
            quiet = f"aeval='val(ch)*(1-{_share(video, mute.when, at_edges=1)})':c=same"
            return picture, self.add([sound], quiet)
        if sound:
            # ffmpeg refuses filter results that nothing uses.
            self._filters.append(f"[{sound}]anullsink")
        return picture, None

    def _denoise(self, video, denoise):
        picture, sound = self.visit(denoise.video)
        if sound:
            how, delay = DENOISERS[denoise.mode]
            # Padded first, so that taking the delay out doesn't lose the end.
            sound = self.add([sound], f"aresample=48000,apad=pad_dur=0.1,{how},"
                                      f"atrim=start={delay},asetpts=PTS-STARTPTS,"
                                      f"apad,atrim=end={video.length:.6f}")
        return picture, sound

    def _music(self, video, music):
        picture, sound = self.visit(music.video)
        index = self.input("-t", f"{video.length:.6f}", "-i", file_url(music.path))
        # Mono is one center channel (FC), which goes to both sides in full;
        # ffmpeg's own conversion to stereo would make it quieter.
        exact = (f"aresample=48000,pan=stereo|FL=FL+FC|FR=FR+FC,"
                 f"apad,atrim=end={video.length:.6f}")
        track = self.add([f"{index}:a:0"], f"volume={music.volume},{exact}")
        if not sound:
            return picture, track
        sound = self.add([sound], exact)
        # Adds the two as they are, and only holds back peaks that would distort.
        return picture, self.add([sound, track], "amix=inputs=2:normalize=0,"
                                                 "alimiter=limit=0.97:level=0:latency=1")

    def _fade_out(self, video, fade):
        picture, sound = self.visit(fade.video)
        start = video.length - fade.length
        # Done one frame early, so that the last frame is fully black.
        frame = float(1 / video.fps)
        picture = self.add([picture], f"fade=t=out:st={start:.6f}:"
                                      f"d={max(frame, fade.length - frame):.6f}")
        if sound:
            sound = self.add([sound], f"afade=t=out:st={start:.6f}:d={fade.length:.6f}")
        return picture, sound

    def _text(self, video, text):
        picture, sound = self.visit(text.video)
        layer = Layer(text.video, text)
        # These frames are big and arrive long before they are needed, so
        # don't let ffmpeg collect many of them.
        index = self.input(
            "-thread_queue_size", "2", "-f", "rawvideo", "-pix_fmt", "rgba",
            "-r", str(video.fps), "-s", f"{video.width}x{video.height}", "-i", layer)
        moved = self.add([f"{index}:v"], frame_timing(video.fps, layer.first))
        # A caption is counted in whole frames, so it may last one longer than joined
        # videos, and the overlay would then hold their last picture.
        count = _frame_count(text.video)
        end = f",trim=end_frame={count}" if count else ""
        return self.add([picture, moved], OVERLAY + end), sound

    def _join(self, video, join):
        shape = (video.width, video.height, video.fps)
        same = all((v.width, v.height, v.fps) == shape for v in join.videos)
        pictures, sounds = [], []
        counts = frame_counts([part.length for part in join.videos], video.fps)
        layouts = {_layout(part) for part in join.videos if part.has_audio}
        for part, count in zip(join.videos, counts):
            picture, sound = self.visit(part)
            if same:
                # Only parts whose pixels have the same shape can be joined.
                picture = self.add([picture], "setsar=1")
            else:
                w, h = video.width, video.height
                picture = self.add(
                    [picture], f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
                               f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1")
            pictures.append(self.add([picture], exact_picture(count, video.fps)))
            if video.has_audio:
                exact = exact_sound(count, video.fps)
                if not sound:
                    sound = self._silence(_layout(video), part.length)
                elif len(layouts) > 1 and _layout(part) == "mono":
                    exact = f"pan=stereo|FL=FC|FR=FC,{exact}"  # see _music
                sounds.append(self.add([sound], exact))
        picture, sound = join_filters(len(counts), video.fps)
        return (self.add(pictures, picture),
                self.add(sounds, sound) if video.has_audio else None)


def build(video):
    """Returns (inputs, filter graph, picture label, sound label or None)."""
    graph = Graph()
    picture, sound = graph.visit(video)
    # An input can't be mapped as if it were a filter result, so always end in one.
    picture = graph.add([picture], "null")
    sound = graph.add([sound], "anull") if sound else None
    return graph.inputs, graph.text(), picture, sound
