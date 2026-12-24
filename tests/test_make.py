import subprocess
import tempfile
import unittest
from pathlib import Path

from pipeline.media import probe
from pipeline.timeline import Range, ScriptError, parse_clip
from tests.test_stage import ROOT, dominant, frames, make_clip


class ParseClip(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "clip.txt"

    def parse(self, text):
        self.path.write_text(text)
        return parse_clip(self.path)

    def test_recording_times_become_clip_times(self):
        cuts, captions = self.parse(
            '# best bits\n'
            '[01:10-01:25]\n'
            '  [01:12-01:15] -> "One"\n'
            '\n'
            '[00:02-00:09.5]\n'
            '[00:05-00:08] -> bounce top left -> "Two" -> [size: big]\n'
            '  [00:02-00:09.5] -> "Whole cut"\n')
        self.assertEqual(cuts, [Range(70, 85, 2), Range(2, 9.5, 5)])
        self.assertEqual([(c.text, c.start, c.end, c.line) for c in captions],
                         [("One", 2, 5, 3), ("Two", 18, 21, 6),
                          ("Whole cut", 15, 22.5, 7)])
        self.assertEqual((captions[1].animation, captions[1].size), ("bounce", "big"))

    def test_mistakes(self):
        for text, line, message in (
                ('[00:01-00:02] -> "Hi"\n[00:00-00:05]\n', 1, "before.*cut"),
                ('[01:00-01:05]\n[00:59-01:02] -> "Hi"\n', 2, "inside.*01:00.*01:05"),
                ('[01:00-01:05]\n[01:04-01:06] -> "Hi"\n', 2, "inside.*01:00.*01:05"),
                ('[01:00-01:05]\n[01:01-01:02] "Hi"\n', 2, "expected.*text"),
                ("[01:00-01:05]\noops\n", 2, "expected a time range")):
            with self.subTest(text), self.assertRaisesRegex(
                    ScriptError, rf"clip\.txt:{line}: .*{message}"):
                self.parse(text)


class MakeVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def make(self, clip, *output, audio=True):
        recording = self.dir / "my recording.mkv"
        if not recording.exists():
            make_clip(recording, audio)
        (self.dir / "clip.txt").write_text(clip)
        return subprocess.run(
            [ROOT / "make-video.sh", recording.name, "clip.txt", *output],
            cwd=self.dir, capture_output=True, text=True)

    def assert_fails(self, result, message):
        self.assertEqual(result.returncode, 1)
        self.assertIn(message, result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_caption_lands_on_its_moment_in_the_recording(self):
        for audio in (True, False):
            with self.subTest(audio=audio):
                (self.dir / "my recording.mkv").unlink(missing_ok=True)
                result = self.make(
                    '[00:04-00:05]\n'
                    '[00:00-00:01]\n'
                    '  [00:00.5-00:01] -> none center center -> "Skill issue, they said" -> [size: big]\n',
                    "my clip.mp4", audio=audio)
                self.assertEqual(result.returncode, 0, result.stderr)
                pixels = frames(self.dir / "my clip.mp4")
                self.assertEqual("".join(map(dominant, pixels)), "b" * 30 + "r" * 30)
                self.assertEqual([p[1] > 5 for p in pixels],
                                 [False] * 45 + [True] * 15)
                info = probe(self.dir / "my clip.mp4")
                self.assertEqual(info.has_audio, audio)
                self.assertAlmostEqual(info.duration, 2, delta=0.05)

    def test_cuts_alone_are_enough(self):
        (self.dir / "staged.mp4").write_text("from stage.sh")
        result = self.make("[00:00-00:01]\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(frames(self.dir / "final.mp4")), 30)
        self.assertEqual((self.dir / "staged.mp4").read_text(), "from stage.sh")

    def test_mistakes_keep_the_previous_output(self):
        final = self.dir / "final.mp4"
        final.write_text("earlier result")
        for clip, message in (
                ("[00:05-00:09]\n", "clip.txt:1: ends at"),
                ('[00:00-00:02]\n[00:00-00:01] -> "😀"\n', "clip.txt:2: the caption font")):
            with self.subTest(clip):
                self.assert_fails(self.make(clip), message)
                self.assertEqual(final.read_text(), "earlier result")

    def test_output_must_be_a_new_video(self):
        clip = "[00:00-00:01]\n"
        self.assert_fails(self.make(clip, "my recording.mkv"), "overwrite")
        # The command used to take captions.txt here.
        captions = self.dir / "captions.txt"
        captions.write_text("mine")
        self.assert_fails(self.make(clip, "captions.txt"), "video file")
        self.assertEqual(captions.read_text(), "mine")


if __name__ == "__main__":
    unittest.main()
