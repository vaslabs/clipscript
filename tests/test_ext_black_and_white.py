import tempfile
import unittest
from pathlib import Path

from tests.test_clj_finish import GAME, loudness
from tests.test_ext_logo import make
from tests.test_stage import frames, make_clip


class BlackAndWhite(unittest.TestCase):
    def test_no_color_left_and_sound_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            make_clip(folder / "rec.mkv")
            result = make(folder, "(-> rec black-and-white (cut [00:01 00:03]))")
            self.assertEqual(result.returncode, 0, result.stderr)
            pixels = frames(folder / "final.mp4")
            self.assertEqual(len(pixels), 60)
            for pixel in pixels:
                self.assertLess(max(pixel) - min(pixel), 6)
            self.assertNotAlmostEqual(pixels[0][0], pixels[-1][0], delta=20)
            self.assertGreater(loudness(folder / "final.mp4", GAME, 1), 1000)


if __name__ == "__main__":
    unittest.main()
