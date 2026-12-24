import subprocess
import tempfile
import unittest
from pathlib import Path

from pipeline.media import probe
from tests.test_stage import ROOT, dominant, frames, make_clip


class MakeVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        make_clip(self.dir / "my recording.mkv")
        (self.dir / "cuts.txt").write_text("[00:04-00:05]\n[00:00-00:01]\n")

    def make(self, captions, *output):
        (self.dir / "captions.txt").write_text(captions)
        return subprocess.run(
            [ROOT / "make-video.sh", "my recording.mkv", "cuts.txt",
             "captions.txt", *output], cwd=self.dir, capture_output=True, text=True)

    def test_cuts_then_captions(self):
        result = self.make('[00:01-00:02] -> none center center -> "Skill issue, they said" -> [size: big]\n',
                           "my clip.mp4")
        self.assertEqual(result.returncode, 0, result.stderr)
        plain, final = frames(self.dir / "staged.mp4"), frames(self.dir / "my clip.mp4")
        self.assertEqual("".join(map(dominant, final)), "b" * 30 + "r" * 30)
        green = lambda pixels: sum(p[1] for p in pixels) / len(pixels)
        self.assertAlmostEqual(green(final[:30]), green(plain[:30]), delta=1)
        self.assertGreater(green(final[30:]), green(plain[30:]) + 5)
        self.assertTrue(probe(self.dir / "my clip.mp4").has_audio)

    def test_default_output(self):
        result = self.make('[00:00-00:01] -> "Hi"\n')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.dir / "final.mp4").exists())

    def test_caption_mistakes_are_found_before_cutting(self):
        for captions, message in (("oops\n", "captions.txt:1: expected"),
                                  ('[00:01-00:03] -> "Hi"\n', "captions.txt:1: ends at")):
            with self.subTest(captions):
                result = self.make(captions)
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse((self.dir / "staged.mp4").exists())

    def test_output_may_not_replace_a_file_in_use(self):
        for output in ("staged.mp4", "my recording.mkv", "captions.txt"):
            with self.subTest(output):
                result = self.make('[00:00-00:01] -> "Hi"\n', output)
                self.assertEqual(result.returncode, 1)
                self.assertIn("overwrite", result.stderr)
                self.assertFalse((self.dir / "staged.mp4").exists())


if __name__ == "__main__":
    unittest.main()
