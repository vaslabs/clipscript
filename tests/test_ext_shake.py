import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageChops

from pipeline.media import probe
from tests.test_stage import ROOT


class Shake(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        # A still picture with a grid, so that every movement comes from the step.
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "lavfi",
             "-i", "color=green:s=320x180:r=30:d=6,drawgrid=w=40:h=40:t=4:c=white",
             "-f", "lavfi", "-i", "sine=d=6", str(self.dir / "rec.mkv")], check=True)

    def make(self, script):
        (self.dir / "goal.clj").write_text(f'(def rec (video "rec.mkv"))\n{script}')
        return subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=self.dir,
                              capture_output=True, text=True, timeout=60)

    def moved(self, script):
        """For each frame, how much it differs from the first one."""
        result = self.make(script)
        self.assertEqual(result.returncode, 0, result.stderr)
        raw = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(self.dir / "final.mp4"),
             "-f", "rawvideo", "-pix_fmt", "gray", "-"],
            check=True, capture_output=True).stdout
        size = 320 * 180
        stills = [Image.frombytes("L", (320, 180), raw[i:i + size])
                  for i in range(0, len(raw), size)]
        return [ImageChops.difference(stills[0], still).resize(
            (1, 1), Image.Resampling.BOX).getpixel((0, 0)) for still in stills]

    def test_shakes_only_then_and_calms_down(self):
        moved = self.moved("(-> rec (cut [00:01 00:03]) (shake [00:02 00:02.5]))")
        self.assertEqual(len(moved), 60)
        self.assertLess(max(moved[:30]), 3)
        self.assertGreater(min(moved[30:38]), 8)
        self.assertLess(max(moved[46:]), 3)
        self.assertTrue(probe(self.dir / "final.mp4").has_audio)

    def test_after_slow_the_time_is_still_the_recordings(self):
        moved = self.moved("(-> rec (cut [00:01 00:02]) (slow 0.5)"
                           " (shake [00:01.5 00:01.75] 0.05))")
        self.assertEqual(len(moved), 60)
        self.assertLess(max(moved[:30]), 3)
        self.assertGreater(moved[30], 8)
        self.assertLess(max(moved[46:]), 3)

    def test_mistakes(self):
        for script, message in (
                ("(shake (cut rec [00:01 00:02]) [00:03 00:04])", "goal.clj:2:32: .*range"),
                ("(shake rec [00:01 00:02] 2)", "goal.clj:2:26: .*between")):
            with self.subTest(script):
                result = self.make(script)
                self.assertEqual(result.returncode, 1)
                self.assertRegex(result.stderr, message)


if __name__ == "__main__":
    unittest.main()
