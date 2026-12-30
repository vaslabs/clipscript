import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from advanced.evaluate import evaluate
from advanced.reader import LangError, read
from advanced.video import Slow, Source, Zoom
from pipeline.media import probe
from tests.test_stage import ROOT, dominant, frames, make_clip

REC = '(def rec (video "rec.mkv"))\n'


class MotionSteps(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.folder = Path(tmp.name)
        make_clip(cls.folder / "rec.mkv")

    def evaluate(self, script):
        return evaluate(read(REC + script), self.folder)

    def test_slow_keeps_the_clock(self):
        v = self.evaluate("(-> rec (cut [00:02 00:04]) (slow 0.5))")
        self.assertEqual((v.start, v.end, v.length), (2, 4, 4))
        v = self.evaluate('(-> rec (cut [00:02 00:04]) (slow 0.5) (text "a" [00:03 00:04]))')
        self.assertEqual((v.made_by.start, v.made_by.length), (2, 2))

    def test_slow_for_a_part_of_the_time(self):
        v = self.evaluate("(-> rec (cut [00:01 00:03]) (slow 0.5 [00:01.5 00:02]))")
        self.assertEqual((v.start, v.end, v.length), (1, 3, 2.5))
        self.assertEqual([v.position(t) for t in (1, 1.25, 1.5, 1.75, 2, 2.5, 3)],
                         [0, 0.25, 0.5, 1, 1.5, 2, 2.5])
        # All of it slowed as well, and two parts, one inside the other.
        v = self.evaluate("(-> rec (cut [00:01 00:03]) (slow 0.5 [00:01.5 00:02]) (slow 0.5))")
        self.assertEqual((v.length, v.position(1.5), v.position(2)), (5, 1, 3))
        v = self.evaluate("(-> rec (slow 0.5 [00:01 00:03]) (slow 0.5 [00:02 00:04]))")
        self.assertEqual([v.position(t) for t in (0, 1, 2, 3, 4)], [0, 1, 3, 7, 9])
        # Cutting later keeps what is left of the slow part.
        slowed = "(-> rec (slow 0.5 [00:01 00:02])"
        for span, length in (("00:01.5 00:03", 2), ("00:02 00:03", 1), ("00:00 00:01.5", 2)):
            with self.subTest(span):
                self.assertEqual(self.evaluate(f"{slowed} (cut [{span}]))").length, length)
        joined = self.evaluate(f"(join {slowed} (cut [00:00 00:04])) (cut rec [00:00 00:01]))")
        self.assertEqual((joined.length, joined.position(3)), (6, 3))

    def test_order_of_text_and_slow_matters(self):
        after = self.evaluate('(-> rec (slow 0.5) (text "a" [00:03 00:04]))')
        before = self.evaluate('(-> rec (text "a" [00:03 00:04]) (slow 0.5))')
        self.assertEqual(after.made_by.length, 2)
        self.assertEqual(before.made_by.video.made_by.length, 1)

    def test_cutting_later_still_reads_only_what_is_needed(self):
        v = self.evaluate("(-> rec (slow 0.5) (zoom 2) (cut [00:02 00:03]))")
        self.assertEqual((v.start, v.end, v.length), (2, 3, 2))
        self.assertIsInstance(v.made_by, Zoom)
        self.assertIsInstance(v.made_by.video.made_by, Slow)
        self.assertEqual(v.made_by.video.made_by.video.made_by,
                         Source(self.folder / "rec.mkv", 2, 1))

    def test_mistakes(self):
        for script, message, column in (
                ("(slow rec 2)", "between 0.1 and 1.*half speed", 11),
                ("(slow rec 1)", "between 0.1 and 1", 11),
                ("(slow rec 0)", "between 0.1 and 1", 11),
                ("(slow rec)", "2 or 3 arguments", 1),
                ("(slow rec 0.5 :left)", "an option, not a range", 15),
                ("(slow rec 0.5 [00:07 00:08])", "00:07-00:08.*00:00-00:06", 15),
                ("(slow rec 1s)", "a length, not a number", 11),
                ("(zoom rec 0.5)", "between 1 and 10.*twice", 11),
                ("(zoom rec 2 :bounce)", "unknown position :bounce.*:top-left", 13),
                ("(zoom rec 2 :botom)", "did you mean :bottom", 13),
                ("(zoom rec 2 :top 3)", "used like", 18),
                ("(zoom rec 2 :top :left)", "already an option", 18),
                ("(zoom rec 2 [00:01 00:01])", "", 13),
                ("(-> rec (cut [00:02 00:03]) (zoom 2 [00:01 00:02]))", "00:01-00:02.*00:02-00:03", 37)):
            with self.subTest(script):
                with self.assertRaisesRegex(LangError, message) as caught:
                    self.evaluate(script)
                self.assertEqual(caught.exception.pos, (2, column))


class MotionVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.final = self.dir / "final.mp4"

    def made(self, script):
        (self.dir / "goal.clj").write_text(REC + script)
        result = subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=self.dir,
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return frames(self.final)

    def test_slow_motion_is_frame_accurate_with_sound(self):
        make_clip(self.dir / "rec.mkv")
        for factor, each, length in ((0.5, 60, 4), (0.25, 120, 8), (0.8, None, 2.5),
                                     (0.3, None, 2 / 0.3)):
            with self.subTest(factor):
                pixels = self.made(f"(-> rec (cut [00:01 00:03]) (slow {factor}))")
                self.assertEqual(len(pixels), round(length * 30))
                if each:
                    self.assertEqual("".join(map(dominant, pixels)), "r" * each + "g" * each)
                self.assertTrue(probe(self.final).has_audio)
                sound = subprocess.run(
                    ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
                     "stream=duration", "-of", "csv=p=0", str(self.final)],
                    capture_output=True, text=True, check=True).stdout
                self.assertAlmostEqual(float(sound), length, delta=0.05)

    def test_slow_part_on_screen(self):
        """Red until 00:02, then green: only the part's own frames last longer."""
        for audio in (True, False):
            make_clip(self.dir / "rec.mkv", audio=audio)
            for steps, colors in (
                    ("(slow 0.5 [00:01.5 00:02])", "r" * 45 + "g" * 30),
                    ("(slow 0.5 [00:02 00:02.5])", "r" * 30 + "g" * 45),
                    ("(slow 0.5 [00:01 00:02])", "r" * 60 + "g" * 30),
                    ("(slow 0.5 [00:02 00:03])", "r" * 30 + "g" * 60),
                    ("(slow 0.5 [00:01.5 00:02]) (slow 0.5)", "r" * 90 + "g" * 60),
                    ("(slow 0.5 [00:01.5 00:02]) (slow 0.25 [00:02 00:02.5])", "r" * 45 + "g" * 75),
                    ("(slow 0.5 [00:01.5 00:02.5]) (cut [00:01.8 00:03])", "r" * 12 + "g" * 45)):
                with self.subTest(steps, audio=audio):
                    pixels = self.made(f"(-> rec (cut [00:01 00:03]) {steps})")
                    self.assertEqual("".join(map(dominant, pixels)), colors)
                    info = probe(self.final)
                    self.assertEqual(info.has_audio, audio)
                    self.assertAlmostEqual(info.duration, len(colors) / 30, delta=0.05)

    def test_text_after_a_slow_part_is_on_its_moment(self):
        make_clip(self.dir / "rec.mkv")
        words = '(text "Skill issue, they" [00:00.5 00:00.8] :none :center :big)'
        pixels = self.made(f"(-> rec (cut [00:00 00:01]) (slow 0.5 [00:00.2 00:00.4]) {words})")
        self.assertEqual([p[1] > 5 for p in pixels],
                         [False] * 21 + [True] * 9 + [False] * 6)

    def test_slow_without_sound(self):
        make_clip(self.dir / "rec.mkv", audio=False)
        self.assertEqual(len(self.made("(-> rec (cut [00:01 00:02]) (slow 0.5))")), 60)

    def test_text_lands_on_its_moment_in_slow_motion(self):
        make_clip(self.dir / "rec.mkv")
        words = '(text "Skill issue, they" [00:00.5 00:00.8] :none :center :big)'
        for steps in (f"(slow 0.5) {words}", f"{words} (slow 0.5)"):
            with self.subTest(steps):
                pixels = self.made(f"(-> rec (cut [00:00 00:01]) {steps})")
                self.assertEqual([p[1] > 5 for p in pixels],
                                 [False] * 30 + [True] * 18 + [False] * 12)

    def test_zoom_for_a_part_of_the_time(self):
        """Only its frames change, whichever way round the options are."""
        # Zooming towards the center puts the white corner out of sight.
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                        "color=red:s=320x180:r=30:d=4,drawbox=w=40:h=40:c=white:t=fill",
                        str(self.dir / "rec.mkv")], check=True)
        rec = "(-> rec (cut [00:01 00:03])"
        plain = self.corners(f"{rec})")
        zoomed = self.corners(f"{rec} (zoom 2 :center))")
        self.assertEqual((set(plain), set(zoomed)), ({True}, {False}))
        for options in (":center [00:01.5 00:02.5]", "[00:01.5 00:02.5]"):
            for before, after, frames in (
                    ("", "", [15, 45]),
                    ("(slow 0.5)", "", [30, 90]),
                    ("", "(slow 0.5)", [30, 90]),
                    ("", "(cut [00:01.7 00:02.7])", [0, 24]),
                    ("", "(cut [00:02.5 00:03])", [0, 0])):
                with self.subTest(options=options, before=before, after=after):
                    shown = self.corners(f"{rec} {before} (zoom 2 {options}) {after})")
                    self.assertEqual([n for n, corner in enumerate(shown) if not corner],
                                     list(range(*frames)))

    def corners(self, script):
        """For each frame, whether the white corner of the picture is in sight."""
        self.made(script)
        raw = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(self.final), "-vf", "crop=10:10:0:0,scale=1:1",
             "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
        return [min(raw[i:i + 3]) > 200 for i in range(0, len(raw), 3)]

    def test_zoom_towards_every_position(self):
        colours = {}
        image = Image.new("RGB", (300, 180))
        names = ("top-left", "top", "top-right", "left", "center", "right",
                 "bottom-left", "bottom", "bottom-right")
        for i, name in enumerate(names):
            colours[name] = (40 + 20 * i, 200 - 15 * i, 60 + 60 * (i % 3))
            image.paste(colours[name], (i % 3 * 100, i // 3 * 60,
                                        i % 3 * 100 + 100, i // 3 * 60 + 60))
        image.save(self.dir / "grid.png")
        subprocess.run(["ffmpeg", "-v", "error", "-loop", "1", "-framerate", "30", "-i",
                        str(self.dir / "grid.png"), "-t", "1", "-c:v", "libx264",
                        "-qp", "0", "-pix_fmt", "yuv444p", str(self.dir / "rec.mkv")],
                       check=True)
        parts = " ".join(f"(-> rec (cut [00:00 00:00.1]) (zoom 3 :{n}))" for n in names)
        pixels = self.made(f"(join {parts} (zoom (cut rec [00:00 00:00.1]) 3))")
        self.assertEqual(len(pixels), 30)
        for i, name in enumerate((*names, "center")):
            with self.subTest(name):
                for got, wanted in zip(pixels[i * 3 + 1], colours[name]):
                    self.assertAlmostEqual(got, wanted, delta=8)

    def test_replay_joins_with_the_original(self):
        make_clip(self.dir / "rec.mkv")
        pixels = self.made("""
            (defn punchline [v words when]
              (text v words when :bottom :bounce :big "#ffd400"))
            (-> (join
                  (-> rec (cut [00:00 00:02]) (punchline "Skill issue" [00:01 00:02]))
                  (-> rec (cut [00:04 00:05]) (slow 0.5) (zoom 2.3 :top-left)
                          (text "Again." :top-left)))
                (text "@spherelimina" :top-right :small))""")
        self.assertEqual("".join(map(dominant, pixels)), "r" * 60 + "b" * 60)
        info = probe(self.final)
        self.assertEqual((info.width, info.height), (320, 180))


if __name__ == "__main__":
    unittest.main()
