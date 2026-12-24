import tempfile
import unittest
from pathlib import Path

from tests.test_clj_finish import GAME, loudness
from tests.test_ext_logo import make
from tests.test_stage import make_clip


class Volume(unittest.TestCase):
    def test_louder_quieter_and_never_distorted(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            make_clip(folder / "rec.mkv")
            levels = {}
            for amount in (1, 0.5, 2, 10):
                result = make(folder, f"(-> rec (cut [00:01 00:02]) (volume {amount}))")
                self.assertEqual(result.returncode, 0, result.stderr)
                levels[amount] = loudness(folder / "final.mp4", GAME, 0.4)
            self.assertAlmostEqual(levels[0.5] / levels[1], 0.5, delta=0.05)
            self.assertAlmostEqual(levels[2] / levels[1], 2, delta=0.1)
            # Ten times would be past the loudest possible; it is held back instead.
            self.assertTrue(28000 < levels[10] < 33500, levels[10])
            result = make(folder, "(volume rec 11)")
            self.assertRegex(result.stderr, "goal.clj:2:13: .*between 0 and 10")


if __name__ == "__main__":
    unittest.main()
