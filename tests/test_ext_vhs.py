import io
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageStat

from tests.test_clj_finish import GAME, loudness
from tests.test_ext_logo import make
from tests.test_stage import dominant, frames, make_clip


class Vhs(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        make_clip(self.dir / "rec.mkv")

    def grain(self, step):
        """How much the brightness varies within one frame of a plain red picture."""
        result = make(self.dir, f"(-> rec (cut [00:00 00:01]) {step})")
        self.assertEqual(result.returncode, 0, result.stderr)
        png = subprocess.run(
            ["ffmpeg", "-v", "error", "-ss", "0.5", "-i", str(self.dir / "final.mp4"),
             "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"],
            check=True, capture_output=True).stdout
        return ImageStat.Stat(Image.open(io.BytesIO(png)).convert("L")).stddev[0]

    def test_stronger_is_rougher(self):
        plain, weak, usual, strong = map(self.grain, ("", "(vhs 0.1)", "(vhs)", "(vhs 1)"))
        self.assertLess(plain, 1)
        self.assertGreater(weak, plain + 0.5)
        self.assertGreater(usual, weak + 0.5)
        self.assertGreater(strong, usual + 0.5)

    def test_length_colors_and_sound_kept(self):
        result = make(self.dir, "(-> rec (vhs 1) (cut [00:01 00:03]))")
        self.assertEqual(result.returncode, 0, result.stderr)
        pixels = frames(self.dir / "final.mp4")
        self.assertEqual("".join(map(dominant, pixels)), "r" * 30 + "g" * 30)
        self.assertGreater(loudness(self.dir / "final.mp4", GAME, 1), 1000)

    def test_strength_out_of_range(self):
        result = make(self.dir, "(vhs rec 2)")
        self.assertEqual(result.returncode, 1)
        self.assertRegex(result.stderr, "goal.clj:2:10: .*between 0 and 1")


if __name__ == "__main__":
    unittest.main()
