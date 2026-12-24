import subprocess
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from PIL import Image

from pipeline.media import probe
from pipeline.render import layout
from pipeline.timeline import Caption, ScriptError, parse_captions

ROOT = Path(__file__).resolve().parent.parent
W, H = 640, 360


def caption(text="Hi", vertical="bottom", horizontal="center"):
    return Caption(0, 1, 1, text, "none", vertical, horizontal)


class ParseCaptions(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "captions.txt"

    def parse(self, line):
        self.path.write_text(line + "\n")
        return parse_captions(self.path)[0]

    def test_options(self):
        for options, expected in {
            "": ("pop", "bottom", "center"),
            "fade-in -> ": ("fade-in", "bottom", "center"),
            "top left -> ": ("pop", "top", "left"),
            "fade-in center center -> ": ("fade-in", "center", "center"),
            "Slide-Up  TOP right->": ("slide-up", "top", "right"),
        }.items():
            with self.subTest(options):
                got = self.parse(f'[00:10-00:13] -> {options}"Skill issue"')
                self.assertEqual(got, Caption(10, 13, 1, "Skill issue", *expected))

    def test_text_is_kept_as_typed(self):
        for text in ['They said "no" -> twice', "doesn't, 100%: \\n #1", "a -> b"]:
            with self.subTest(text):
                self.assertEqual(self.parse(f'[00:00-00:01] -> "{text}"').text, text)

    def test_style(self):
        for style, expected in {
            "": ("#ffffff", "default"),
            " -> [color: #FF8800 size: big]": ("#ff8800", "big"),
            "->[size:small,color:#f80]": ("#ff8800", "small"),
            " -> [color: default size: default]": ("#ffffff", "default"),
            " -> [size: big]": ("#ffffff", "big"),
        }.items():
            with self.subTest(style):
                got = self.parse(f'[00:00-00:01] -> pop top left -> "Hi"{style}')
                self.assertEqual((got.text, got.color, got.size), ("Hi", *expected))

    def test_style_lookalike_inside_the_text_is_text(self):
        got = self.parse('[00:00-00:01] -> "a" -> [size: big]"')
        self.assertEqual((got.text, got.size), ('a" -> [size: big]', "default"))

    def test_style_mistakes(self):
        for style, message in {
            "[color: red]": "color red.*#",
            "[color: #12345]": "color #12345",
            "[size: huge]": "size huge.*small, default, big",
            "[weight: bold]": "weight.*color.*size",
            "[size: big size: small]": "size.*twice",
            "[big]": "expected",
            "[]": "expected",
        }.items():
            with self.subTest(style), self.assertRaisesRegex(
                    ScriptError, rf"captions\.txt:1: .*{message}"):
                self.parse(f'[00:00-00:01] -> "Hi" -> {style}')

    def test_mistakes(self):
        for line, message in {
            '[00:00-00:01] "Hi"': "expected",
            "[00:00-00:01] -> Hi": "expected",
            '[00:00-00:01] -> ""': "empty",
            '[00:05-00:01] -> "Hi"': "after the start",
            '[00:00-00:01] -> wobble -> "Hi"': "wobble.*fade-in",
            '[00:00-00:01] -> pop bottom -> "Hi"': "position",
            '[00:00-00:01] -> pop left bottom -> "Hi"': "position",
        }.items():
            with self.subTest(line), self.assertRaisesRegex(
                    ScriptError, rf"captions\.txt:1: .*{message}"):
                self.parse(line)


class Layout(unittest.TestCase):
    def test_nine_positions(self):
        for row, vertical in enumerate(("top", "center", "bottom")):
            for column, horizontal in enumerate(("left", "center", "right")):
                with self.subTest(f"{vertical} {horizontal}"):
                    s = layout(caption("Hi", vertical, horizontal), W, H)
                    x, y = s.x + s.image.width / 2, s.y + s.image.height / 2
                    self.assertEqual((int(y / H * 3), int(x / W * 3)), (row, column))

    def test_text_stays_in_frame(self):
        texts = ["They said football doesn't make sense on bar tables",
                 "word " * 120, "W" * 20]
        for size in ((W, H), (H, W)):
            for text in texts:
                with self.subTest(size=size, text=text[:10]):
                    s = layout(caption(text), *size)
                    self.assertGreaterEqual(min(s.x, s.y), 0)
                    self.assertLessEqual(s.x + s.image.width, size[0] * 0.95 + 1)
                    self.assertLessEqual(s.y + s.image.height, size[1])

    def test_sizes(self):
        small, default, big = (
            layout(replace(caption(), size=size), W, H).image.height
            for size in ("small", "default", "big"))
        self.assertLess(small * 1.2, default)
        self.assertLess(default * 1.2, big)

    def test_color_with_a_readable_outline(self):
        for color, fill, outline in (("#ff8800", (255, 136, 0), (0, 0, 0)),
                                     ("#101040", (16, 16, 64), (255, 255, 255))):
            with self.subTest(color):
                image = layout(replace(caption(), color=color), W, H).image
                solid = {p[:3] for _, p in image.getcolors(1 << 20) if p[3] == 255}
                self.assertLessEqual({fill, outline}, solid)

    def test_text_that_cannot_fit_is_reported(self):
        with self.assertRaisesRegex(ScriptError, "too long"):
            layout(caption("W" * 80), H, W)

    def test_characters_missing_from_the_font_are_reported(self):
        with self.assertRaisesRegex(ScriptError, "😀"):
            layout(caption("ok 😀"), W, H)


class CaptionVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.source = self.dir / "my staged.mp4"
        self.script = self.dir / "captions.txt"
        self.out = self.dir / "final.mp4"

    def make_source(self, audio=True):
        sound = ["-f", "lavfi", "-i", "sine=d=2"] if audio else []
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                        f"color=black:s={W}x{H}:r=30:d=2", *sound,
                        "-pix_fmt", "yuv420p", str(self.source)], check=True)

    def caption(self, script):
        self.script.write_text(script)
        return subprocess.run([ROOT / "caption.sh", self.source, self.script],
                              cwd=self.dir, capture_output=True, text=True)

    def frames(self):
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(self.out), "-f",
                              "rawvideo", "-pix_fmt", "gray", "-"],
                             check=True, capture_output=True).stdout
        return [Image.frombytes("L", (W, H), raw[i:i + W * H])
                for i in range(0, len(raw), W * H)]

    @staticmethod
    def lit(image, box=None):
        return (image.crop(box) if box else image).getextrema()[1] > 200

    def test_text_shows_exactly_during_its_range(self):
        self.make_source()
        result = self.caption('[00:00.5-00:01] -> none top left -> "Hi"\n')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([self.lit(f) for f in self.frames()],
                         [False] * 15 + [True] * 15 + [False] * 30)
        info = probe(self.out)
        self.assertTrue(info.has_audio)
        self.assertAlmostEqual(info.duration, 2, delta=0.05)

    def test_text_goes_away_at_times_that_are_not_exact_in_binary(self):
        self.make_source()
        for end, last in (("00:00.8", 24), ("00:01.8", 54), ("00:01.1", 33)):
            with self.subTest(end):
                result = self.caption(f'[00:00.3-{end}] -> none top left -> "Hi"\n')
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual([self.lit(f) for f in self.frames()],
                                 [False] * 9 + [True] * (last - 9) + [False] * (60 - last))

    def test_overlapping_captions_without_sound(self):
        self.make_source(audio=False)
        result = self.caption('[00:00-00:02] -> none top left -> "One"\n'
                              '[00:01-00:02] -> none bottom right -> "Two"\n')
        self.assertEqual(result.returncode, 0, result.stderr)
        frames = self.frames()
        self.assertEqual(len(frames), 60)
        first, second = (0, 0, W // 2, H // 2), (W // 2, H // 2, W, H)
        self.assertEqual([self.lit(frames[15], b) for b in (first, second)],
                         [True, False])
        self.assertEqual([self.lit(frames[45], b) for b in (first, second)],
                         [True, True])

    def test_mistake_keeps_previous_output(self):
        self.make_source()
        self.out.write_text("earlier result")
        result = self.caption('[00:01-00:09] -> "Hi"\n')
        self.assertEqual(result.returncode, 1)
        self.assertRegex(result.stderr, r"captions\.txt:1: ")
        self.assertNotIn("Traceback", result.stderr)
        self.assertEqual(self.out.read_text(), "earlier result")


if __name__ == "__main__":
    unittest.main()
