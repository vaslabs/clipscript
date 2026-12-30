import io
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from advanced.evaluate import evaluate
from advanced.graph import build
from advanced.reader import LangError, read
from advanced.video import Crop, Source, Zoom
from pipeline.media import probe
from tests.test_stage import ROOT

REC = '(def rec (video "rec.mkv"))\n'
RED, GREEN, BLUE, WHITE = (255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 255)
BLACK = 0, 0, 0


def ffmpeg(*args):
    return subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)],
                          check=True, capture_output=True).stdout


def noise(path, size, *how, pixels="yuv420p"):
    """Ten frames in which every pixel is random, stored without any loss."""
    ffmpeg("-f", "lavfi", "-i", f"nullsrc=s={size}:r=10:d=1,format={pixels},"
           "geq=lum='16+random(1)*200':cb='16+random(2)*200':cr='16+random(3)*200'",
           *how, path)


def part(raw, size, box, frames=range(10), pairs=2):
    """These pixels of raw frames; the box is x, y, width, height.

    `pairs` is 2 when color is stored for pairs of pixels, as in yuv420p, or 1.
    """
    kept, area = [], size[0] * size[1]
    each = area + 2 * area // pairs ** 2
    for frame in frames:
        first = frame * each
        for step in (1, pairs, pairs):  # brightness, then the two of color
            wide = size[0] // step
            x, y, w, h = (n // step for n in box)
            kept += [raw[first + row * wide + x:first + row * wide + x + w]
                     for row in range(y, y + h)]
            first += area // step ** 2
    return b"".join(kept)


class CropCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.dir = Path(tmp.name)
        # Red and green above blue and white, with sound.
        image = Image.new("RGB", (400, 200), RED)
        image.paste(GREEN, (200, 0, 400, 100))
        image.paste(BLUE, (0, 100, 200, 200))
        image.paste(WHITE, (200, 100, 400, 200))
        image.save(cls.dir / "tables.png")
        ffmpeg("-loop", 1, "-framerate", 30, "-i", cls.dir / "tables.png", "-f", "lavfi",
               "-i", "sine", "-t", 2, "-pix_fmt", "yuv444p", cls.dir / "rec.mkv")

    def evaluate(self, script):
        return evaluate(read(script), self.dir)

    def box(self, video):
        return video.made_by.x, video.made_by.y, video.width, video.height


class CropStep(CropCase):
    def test_shares_become_even_pixels(self):
        """The editor in web/ has to give the same numbers."""
        for size, shares, box in (
                ("1920x1080", "0.25 0.1 0.5 0.8", (480, 108, 960, 864)),
                ("1920x1080", "0 0 1 0.96", (0, 0, 1920, 1036)),
                ("1920x1080", "0.3333 0 0.3333 1", (640, 0, 640, 1080)),
                ("1366x768", "0.1 0.2 0.45 0.55", (136, 154, 614, 422)),
                ("320x180", "0.253 0.253 0.503 0.503", (80, 46, 160, 90)),
                ("320x180", "0.209375 0 0.5 1", (68, 0, 160, 180)),  # 67 is halfway: up
                ("320x180", "0.496875 0 0.503125 1", (158, 0, 162, 180)),  # both go up
                ("320x180", "0 0 1 1", (0, 0, 320, 180)),
                ("320x180", "0.43 0 0.57 1", (138, 0, 182, 180))):
            with self.subTest(size=size, shares=shares):
                path = self.dir / f"{size}.mkv"
                if not path.exists():
                    ffmpeg("-f", "lavfi", "-i", f"color=red:s={size}:r=10:d=0.2", path)
                video = self.evaluate(f'(crop (video "{size}.mkv") {shares})')
                self.assertEqual(self.box(video), box)

    def test_clock_sound_and_cutting_later(self):
        v = self.evaluate(REC + "(-> rec (crop 0 0 0.5 0.5) (zoom 2) (cut [00:01 00:02]))")
        self.assertEqual((v.width, v.height, v.start, v.end), (200, 100, 1, 2))
        self.assertTrue(v.has_audio)
        self.assertIsInstance(v.made_by, Zoom)
        self.assertIsInstance(v.made_by.video.made_by, Crop)
        self.assertEqual(v.made_by.video.made_by.video.made_by,
                         Source(self.dir / "rec.mkv", 1, 1))

    def test_mistakes(self):
        for script, message, column in (
                ("(crop rec 0.5 0 0.6 1)", "0.5 from the left and is 0.6 wide.*past the right", 11),
                ("(crop rec 0 0.5 1 0.6)", "0.5 from the top and is 0.6 high.*past the bottom", 11),
                ("(crop rec -0.1 0 0.5 1)", "from 0 to 1.*half.*used like", 11),
                ("(crop rec 0 0 50 1)", "from 0 to 1", 15),
                ("(crop rec 0 0 0.1 1)", "only 40x200 pixels.*at least 64x64", 11),
                ("(crop rec 0 0 1 0)", "only 400x0 pixels", 11),
                ("(crop rec 0 0 1)", "5 arguments counting the video, but got 4", 1),
                ("(crop rec :left)", "5 arguments", 1),
                ("(crop rec 0 0 1 :top)", "an option, not a number", 17),
                ("(crop rec 0 0 0.5 1 [00:00 00:01])", "whole video.*zoom", 21),
                ("(crop rec [00:00 00:01])", "whole video.*zoom", 11)):
            with self.subTest(script):
                with self.assertRaisesRegex(LangError, message) as caught:
                    self.evaluate(REC + script)
                self.assertEqual(caught.exception.pos, (2, column))


class CropPixels(CropCase):
    """Exactly the recording's own pixels, before the video is compressed."""

    def drawn(self, script, pixels="yuv420p"):
        inputs, graph, picture, _ = build(self.evaluate(script))
        return ffmpeg(*inputs, "-filter_complex", graph, "-map", f"[{picture}]",
                      "-pix_fmt", pixels, "-f", "rawvideo", "-")

    def recording(self, name):
        return ffmpeg("-i", self.dir / name, "-pix_fmt", "yuv420p", "-f", "rawvideo", "-")

    def test_every_pixel_and_frame(self):
        noise(self.dir / "noise.mkv", "322x182", "-c:v", "ffv1")
        raw, size = self.recording("noise.mkv"), (322, 182)
        for steps, box, frames in (
                ("(crop 0.25 0.1 0.5 0.8)", (80, 18, 162, 146), range(10)),
                ("(crop 0.6 0.5 0.4 0.5)", (194, 90, 128, 92), range(10)),
                ("(crop 0 0 1 1)", (0, 0, 322, 182), range(10)),
                ("(cut [00:00.3 00:00.7]) (crop 0.25 0.1 0.5 0.8)", (80, 18, 162, 146),
                 range(3, 7)),
                ("(crop 0.25 0.1 0.5 0.8) (cut [00:00.3 00:00.7])", (80, 18, 162, 146),
                 range(3, 7)),
                # The second is a share of what the first one left.
                ("(crop 0.25 0.1 0.5 0.8) (crop 0.5 0.5 0.5 0.5)", (160, 90, 82, 74), range(10))):
            with self.subTest(steps):
                self.assertEqual(self.drawn(f'(-> (video "noise.mkv") {steps})'),
                                 part(raw, size, box, frames))

    def test_odd_size(self):
        noise(self.dir / "odd.mkv", "321x181", "-c:v", "ffv1", pixels="yuv444p")
        raw = ffmpeg("-i", self.dir / "odd.mkv", "-f", "rawvideo", "-")
        # The last column and row are left out first, so these are shares of 320x180.
        self.assertEqual(self.drawn('(crop (video "odd.mkv") 0.25 0.1 0.5 0.8)', "yuv444p"),
                         part(raw, (321, 181), (80, 18, 160, 144), pairs=1))

    def test_upright_phone_recording(self):
        noise(self.dir / "flat.mp4", "320x180", "-c:v", "libx264", "-qp", 0)
        ffmpeg("-display_rotation", 90, "-i", self.dir / "flat.mp4", "-c", "copy",
               self.dir / "phone.mp4")
        raw = self.recording("phone.mp4")
        self.assertEqual(self.drawn('(crop (video "phone.mp4") 0.1 0.5 0.8 0.25)'),
                         part(raw, (180, 320), (18, 160, 144, 80)))

    def test_joining_parts_of_the_same_shape(self):
        noise(self.dir / "noise.mkv", "322x182", "-c:v", "ffv1")
        raw, size = self.recording("noise.mkv"), (322, 182)
        # Equal shares give equal sizes wherever the part is, so nothing is scaled.
        self.assertEqual(
            self.drawn('(def rec (video "noise.mkv")) (join (crop rec 0 0 0.3333 1)'
                       ' (crop rec 0.3333 0 0.3333 1) (crop rec 0.6667 0 0.3333 1))'),
            b"".join(part(raw, size, (x, 0, 108, 182)) for x in (0, 108, 214)))


class CropVideo(CropCase):
    def picture(self, script, time=0.1):
        (self.dir / "goal.clj").write_text(REC + script)
        result = subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=self.dir,
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.info = probe(self.dir / "final.mp4")
        png = ffmpeg("-ss", time, "-i", self.dir / "final.mp4", "-frames:v", 1,
                     "-f", "image2pipe", "-c:v", "png", "-")
        return Image.open(io.BytesIO(png)).convert("RGB")

    def assert_colours(self, image, spots):
        for spot, wanted in spots.items():
            for a, b in zip(image.getpixel(spot), wanted):
                self.assertAlmostEqual(a, b, delta=12, msg=f"{spot} {image.getpixel(spot)}")

    def test_shape_and_sound(self):
        image = self.picture("(crop rec 0.25 0.25 0.75 0.5)")
        self.assertEqual(image.size, (300, 100))
        self.assertTrue(self.info.has_audio)
        self.assertAlmostEqual(self.info.duration, 2, delta=0.05)
        self.assert_colours(image, {(94, 44): RED, (106, 44): GREEN, (94, 56): BLUE,
                                    (106, 56): WHITE, (296, 4): GREEN})

    def test_zoom_towards_a_side_of_what_is_left(self):
        image = self.picture("(-> rec (crop 0.25 0 0.5 1) (zoom 2 :top-left [00:01 00:02]))")
        self.assertEqual(image.size, (200, 200))
        self.assert_colours(image, {(20, 20): RED, (180, 20): GREEN, (20, 180): BLUE})
        image = self.picture("(-> rec (crop 0.25 0 0.5 1) (zoom 2 :top-left [00:01 00:02]))", 1.5)
        self.assert_colours(image, {(20, 20): RED, (180, 20): RED, (20, 180): RED})

    def test_vertical(self):
        image = self.picture("(-> rec (crop 0.5 0 0.5 1) (vertical :blur))")
        self.assertEqual(image.size, (1080, 1920))
        # A square of green over white across the whole width, in the middle.
        self.assert_colours(image, {(10, 440): GREEN, (1070, 940): GREEN,
                                    (10, 980): WHITE, (1070, 1480): WHITE})
        image = self.picture("(-> rec (crop 0 0.5 0.5 0.5) vertical)")
        self.assert_colours(image, {(10, 10): BLUE, (1070, 1910): BLUE})

    def test_text_and_logo_fit_the_new_size(self):
        Image.new("RGB", (50, 50), WHITE).save(self.dir / "logo.png")
        image = self.picture('(-> rec (crop 0 0 0.5 1) (text "Hi" :none :center :big "#00ff00")'
                             ' (logo "logo.png" 0.25 :bottom-right))')
        self.assertEqual(image.size, (200, 200))
        self.assert_colours(image, {(167, 167): WHITE, (196, 196): BLUE, (10, 10): RED})
        green = [x for x in range(200) for y in range(200)
                 if image.getpixel((x, y))[1] > 200 and image.getpixel((x, y))[0] < 60]
        self.assertAlmostEqual((min(green) + max(green)) / 2, 100, delta=8)

    def test_joining_other_shapes_gets_black_bars(self):
        script = "(join (crop rec 0 0 0.5 1) (crop rec 0.5 0 0.5 0.5))"
        image = self.picture(script)
        self.assertEqual(image.size, (200, 200))
        self.assert_colours(image, {(4, 4): RED, (196, 196): BLUE})
        self.assertAlmostEqual(self.info.duration, 4, delta=0.05)
        self.assert_colours(self.picture(script, 2.5),
                            {(100, 40): BLACK, (4, 100): GREEN, (196, 100): GREEN,
                             (100, 160): BLACK})


if __name__ == "__main__":
    unittest.main()
