import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from advanced.evaluate import evaluate
from advanced.reader import LangError, read
from advanced.video import Text
from tests.font_files import BAD, GOOD
from tests.test_stage import ROOT, dominant, frames, make_clip

REC = '(def rec (video "rec.mkv"))\n'


class TextStep(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.folder = Path(tmp.name)
        make_clip(cls.folder / "rec.mkv")

    def text(self, options, before="rec"):
        return evaluate(read(f'{REC}(text {before} "Hi there" {options})'), self.folder)

    def look(self, options):
        c = self.text(options).made_by.caption
        return c.vertical, c.horizontal, c.animation, c.size, c.color

    def test_options_in_any_order(self):
        for options, expected in {
            "": ("bottom", "center", "pop", "default", "#ffffff"),
            ":top": ("top", "center", "pop", "default", "#ffffff"),
            ":center": ("center", "center", "pop", "default", "#ffffff"),
            ":left": ("center", "left", "pop", "default", "#ffffff"),
            ':big "#F80" :bounce :bottom-right':
                ("bottom", "right", "bounce", "big", "#ff8800"),
            ':none [00:01 00:02] "#112233" :small :top-left':
                ("top", "left", "none", "small", "#112233"),
        }.items():
            with self.subTest(options):
                self.assertEqual(self.look(options), expected)

    def test_fonts(self):
        for options, font in {"": "montserrat", ":comic": "comic", ':big :retro "#f80"': "retro",
                              ":narrow :top": "narrow", ":classic": "classic"}.items():
            with self.subTest(options):
                self.assertEqual(self.text(options).made_by.caption.font, font)

    def test_font_files(self):
        shutil.copy(GOOD, self.folder / "Το δικό μου.ttf")
        script = evaluate(read(f'{REC}(text rec "Hi" :big "#f80" "Το δικό μου.ttf")'), self.folder)
        caption = script.made_by.caption
        self.assertEqual((caption.font, caption.color, caption.size),
                         (self.folder / "Το δικό μου.ttf", "#ff8800", "big"))

    def test_font_files_that_cannot_be_used(self):
        (self.folder / "bad.otf").write_bytes(b"nothing")
        shutil.copy(GOOD, self.folder / "good.otf")
        (self.folder / "web.woff2").write_bytes(BAD["web 2"][0])
        for line, message in (('"gone.ttf"', "file not found: .*gone.ttf"),
                              ('"bad.otf"', "bad.otf is damaged or isn't a font"),
                              ('"web.woff2"', "web.woff2 is a web font"),
                              (':comic "good.otf"', "the font is given twice")):
            with self.subTest(line), self.assertRaisesRegex(LangError, message):
                self.text(line)

    def test_times_follow_the_clock(self):
        v = self.text("[00:04.5 00:05]", "(cut rec [00:04 00:06])")
        self.assertIsInstance(v.made_by, Text)
        self.assertEqual((v.made_by.start, v.made_by.length), (0.5, 0.5))
        self.assertEqual((v.start, v.end, v.length), (4, 6, 2))
        v = self.text("", "(cut rec [00:04 00:06])")
        self.assertEqual((v.made_by.start, v.made_by.length), (0, 2))

    def test_mistakes(self):
        for script, message, column in (
                ('(text rec "a" :wobble)', "unknown option :wobble.*:bounce", 15),
                ('(text rec "a" :botom)', "did you mean :bottom", 15),
                ('(text rec "a" :top :left)', "position is given twice", 20),
                ('(text rec "a" :pop :bounce)', "animation is given twice", 20),
                ('(text rec "a" :big :small)', "size is given twice", 20),
                ('(text rec "a" :comic :retro)', "the font is given twice", 22),
                ('(text rec "a" :comick)', "did you mean :comic", 15),
                ('(text rec "a😀" :comic)', "the font Comic has no character 😀", 11),
                ('(text rec "a" "red")', "color red.*#ff8800", 15),
                ('(text rec "a" 2)', "a number", 15),
                ('(text rec "a" [00:05 00:07])', "00:05-00:07.*00:00-00:06", 15),
                ('(text rec " ")', "empty", 11),
                ('(text rec "😀")', "font has no character", 11),
                ("(text rec)", "used like", 1),
                ('(text "a" rec)', "text, not a video", 7)):
            with self.subTest(script):
                with self.assertRaisesRegex(LangError, message) as caught:
                    evaluate(read(REC + script), self.folder)
                self.assertEqual(caught.exception.pos, (2, column))


class TextVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        make_clip(self.dir / "rec.mkv")

    def make(self, script, *args):
        (self.dir / "goal.clj").write_text(REC + script)
        return subprocess.run([ROOT / "make-video.sh", *(args or ("goal.clj",))],
                              cwd=self.dir, capture_output=True, text=True, timeout=60)

    def made(self, script):
        result = self.make(script)
        self.assertEqual(result.returncode, 0, result.stderr)
        return frames(self.dir / "final.mp4")

    def test_text_shows_exactly_during_its_range(self):
        # Red has no green in it, so any green comes from the white text.
        pixels = self.made('(-> rec (cut [00:00 00:01])\n'
                           '  (text "Skill issue, they" [00:00.5 00:00.8] :none :center :big))')
        self.assertEqual([p[1] > 5 for p in pixels],
                         [False] * 15 + [True] * 9 + [False] * 6)

    def test_text_on_parts_and_on_the_joined_video(self):
        # Blue then red; both also have no green.
        script = ('(-> (join (-> rec (cut [00:04 00:05])\n'
                  '             (text "Skill issue, they" [00:04.5 00:05] :none :center :big))\n'
                  '          (cut rec [00:00 00:01]))\n'
                  '    (text "Skill issue, they" [00:01.5 00:02] :none :center :big))')
        pixels = self.made(script)
        self.assertEqual("".join(map(dominant, pixels)), "b" * 30 + "r" * 30)
        self.assertEqual([p[1] > 5 for p in pixels],
                         ([False] * 15 + [True] * 15) * 2)

    def test_same_look_as_the_simple_language(self):
        advanced = self.made('(-> (cut rec [00:00 00:02])\n'
                             '  (text "Skill issue, they said" [00:00.5 00:01.8]'
                             ' :bounce :top-left :big "#ffd400"))')
        (self.dir / "clip.txt").write_text(
            '[00:00-00:02]\n[00:00.5-00:01.8] -> bounce top left -> '
            '"Skill issue, they said" -> [size: big color: #ffd400]\n')
        self.assertEqual(self.make("rec", "rec.mkv", "clip.txt", "simple.mp4").returncode, 0)
        simple = frames(self.dir / "simple.mp4")
        self.assertEqual(len(advanced), len(simple))
        for a, b in zip(advanced, simple):
            for x, y in zip(a, b):
                self.assertAlmostEqual(x, y, delta=1)

    def test_text_adds_no_frame_to_a_joined_video(self):
        # Together 60.4 frames, of which the join keeps 60; and 45.4 after the cuts.
        join = "(join (cut rec [00:00 00:01]) (cut rec [00:04 00:05.0133]))"
        for steps, count in (
                ('(text "Hi")', 60),
                ('(text "Hi" [00:01 00:02.0133])', 60),
                ('(text "Hi" [00:00 00:01])', 60),
                ('(text "Hi") (text "Ho" :top)', 60),
                ('(zoom 2) (vertical) (fade-out) (text "Hi")', 60),
                ('(cut [00:00.5 00:02.0133]) (text "Hi")', 45),
                ('(cut [00:00 00:01.0133]) (text "Hi")', 30)):
            with self.subTest(steps):
                plain = self.made(f"(-> {join} {steps.split('(text')[0]})")
                self.assertEqual(len(plain), count)
                self.assertEqual(len(self.made(f"(-> {join} {steps})")), count)

    def test_text_on_a_slowed_join_keeps_its_length(self):
        join = "(-> (join (cut rec [00:00 00:01]) (cut rec [00:04 00:05.0133])) (slow 0.5)"
        self.assertEqual(len(self.made(f'{join} (text "Hi"))')), len(self.made(f"{join})")))

    def test_many_captions_do_not_hang(self):
        parts = "\n".join(f'(-> rec (cut [00:0{i % 5} 00:0{i % 5 + 1}]) (text "Part {i}"))'
                          for i in range(20))
        self.assertEqual(len(self.made(f'(-> (join {parts}) (text "@me" :top-right))')), 600)

    def test_ffmpeg_failing_does_not_hang(self):
        result = self.make('(text (text rec "a") "b")', "goal.clj", "no/such/folder.mp4")
        self.assertEqual(result.returncode, 1)
        self.assertNotIn("Traceback", result.stderr)


if __name__ == "__main__":
    unittest.main()
