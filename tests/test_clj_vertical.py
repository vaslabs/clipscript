import io
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from advanced.evaluate import evaluate
from advanced.reader import LangError, read
from advanced.video import Source, Vertical
from pipeline.media import probe
from tests.test_stage import ROOT

REC = '(def rec (video "rec.mkv"))\n'
STRIPES = {"left": (255, 0, 0), "center": (0, 255, 0), "right": (0, 0, 255)}


class VerticalCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.dir = Path(tmp.name)
        # Red, green and blue stripes, side by side.
        image = Image.new("RGB", (320, 180))
        for i, colour in enumerate(STRIPES.values()):
            image.paste(colour, (i * 107, 0, i * 107 + 107, 180))
        image.save(cls.dir / "stripes.png")
        subprocess.run(["ffmpeg", "-v", "error", "-loop", "1", "-framerate", "30", "-i",
                        str(cls.dir / "stripes.png"), "-f", "lavfi", "-i", "sine", "-t", "2",
                        "-pix_fmt", "yuv444p", str(cls.dir / "rec.mkv")], check=True)

    def evaluate(self, script):
        return evaluate(read(REC + script), self.dir)

    def picture(self, script):
        (self.dir / "goal.clj").write_text(REC + script)
        result = subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=self.dir,
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.info = probe(self.dir / "final.mp4")
        png = subprocess.run(["ffmpeg", "-v", "error", "-ss", "0.1", "-i",
                              str(self.dir / "final.mp4"), "-frames:v", "1", "-f",
                              "image2pipe", "-c:v", "png", "-"],
                             check=True, capture_output=True).stdout
        return Image.open(io.BytesIO(png)).convert("RGB")

    def assert_colour(self, got, wanted, delta=12):
        for a, b in zip(got, wanted):
            self.assertAlmostEqual(a, b, delta=delta)


class VerticalStep(VerticalCase):
    def test_size_clock_and_cutting_later(self):
        v = self.evaluate("(-> rec vertical (cut [00:01 00:02]))")
        self.assertEqual((v.width, v.height, v.start, v.end), (1080, 1920, 1, 2))
        self.assertIsInstance(v.made_by, Vertical)
        self.assertEqual(v.made_by.video.made_by, Source(self.dir / "rec.mkv", 1, 1))

    def test_text_keeps_clear_of_instagrams_own_buttons(self):
        for position, top, bottom in ((":bottom", 0, 0.8), (":top", 0.13, 1)):
            sprite = self.evaluate(f'(-> rec vertical (text "Hi" {position}))').made_by.sprite
            self.assertGreaterEqual(sprite.y, 1920 * top)
            self.assertLessEqual(sprite.y + sprite.image.height, 1920 * bottom + 1)
        sprite = self.evaluate('(text rec "Hi")').made_by.sprite
        self.assertGreater(sprite.y + sprite.image.height, 180 * 0.9)

    def test_mistakes(self):
        for script, message, column in (
                ("(vertical rec :blurr)", "unknown option :blurr, did you mean :blur", 15),
                ("(vertical rec 2)", "a number, not an option", 15)):
            with self.subTest(script):
                with self.assertRaisesRegex(LangError, message) as caught:
                    self.evaluate(script)
                self.assertEqual(caught.exception.pos, (2, column))


class VerticalCrop(VerticalCase):
    def test_fills_the_screen_from_the_chosen_side(self):
        for option, stripe in (("", "center"), (":left", "left"), (":top-right", "right")):
            with self.subTest(option):
                image = self.picture(f"(-> rec (cut [00:00 00:00.5]) (vertical {option}))")
                self.assertEqual(image.size, (1080, 1920))
                for spot in ((60, 60), (540, 960), (1020, 1860)):
                    self.assert_colour(image.getpixel(spot), STRIPES[stripe])
        self.assertTrue(self.info.has_audio)
        self.assertAlmostEqual(self.info.duration, 0.5, delta=0.05)


class VerticalBlur(VerticalCase):
    def test_whole_picture_on_a_blurred_background(self):
        image = self.picture("(-> rec (cut [00:00 00:00.5]) (vertical :blur))")
        self.assertEqual(image.size, (1080, 1920))
        for x, stripe in ((180, "left"), (540, "center"), (900, "right")):
            for y in (690, 960, 1230):  # the picture is 608 high, in the middle
                self.assert_colour(image.getpixel((x, y)), STRIPES[stripe])
        # Above and below is the darker background, cropped to the middle stripe.
        for y in (100, 600, 1320, 1820):
            red, green, blue = image.getpixel((540, y))
            self.assertTrue(80 < green < 220, green)

    def test_joined_with_text_and_zoom(self):
        image = self.picture('(-> (join (cut rec [00:00 00:00.2])'
                             ' (-> rec (cut [00:01 00:01.2]) (slow 0.5) (zoom 2)))\n'
                             '    (vertical :blur) (text "Hi" :none :center :big))')
        self.assertEqual(image.size, (1080, 1920))
        self.assertAlmostEqual(self.info.duration, 0.6, delta=0.05)


class AlreadyVertical(VerticalCase):
    def test_tall_recordings(self):
        for size in ("180x320", "120x400"):
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                            f"color=red:s={size}:r=30:d=0.5", str(self.dir / "tall.mkv")],
                           check=True)
            for option in ("", ":blur"):
                with self.subTest(size=size, option=option):
                    image = self.picture(f'(vertical (video "tall.mkv") {option})')
                    self.assertEqual(image.size, (1080, 1920))
                    self.assert_colour(image.getpixel((540, 960)), (255, 0, 0))


if __name__ == "__main__":
    unittest.main()
