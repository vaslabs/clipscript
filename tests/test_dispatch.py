import subprocess
import tempfile
import unittest

from tests.test_stage import ROOT


class Dispatch(unittest.TestCase):
    def run_tool(self, *args):
        with tempfile.TemporaryDirectory() as folder:
            return subprocess.run([ROOT / "make-video.sh", *args], cwd=folder,
                                  capture_output=True, text=True)

    def test_extension_picks_the_language(self):
        self.assertIn("cannot read goal.clj", self.run_tool("goal.clj").stderr)
        self.assertIn("cannot read clip.txt", self.run_tool("rec.mkv", "clip.txt").stderr)
        self.assertIn("cannot read GOAL.CLJ", self.run_tool("GOAL.CLJ").stderr)

    def test_wrong_usage_shows_the_right_one(self):
        for args, message in (
                (("rec.mkv", "goal.clj"), "names its own recordings"),
                (("clip.txt",), "recording.mkv clip.txt"),
                (("rec.mkv", "clip.md"), ".txt or .clj"),
                (("rec.mkv",), ".txt or .clj"),
                (("goal.clj", "a.mp4", "b.mp4"), "goal.clj [final.mp4]"),
                ((), "goal.clj [final.mp4]")):
            with self.subTest(args):
                result = self.run_tool(*args)
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.assertNotIn("Traceback", result.stderr)

    def test_help(self):
        result = self.run_tool("--help")
        self.assertEqual(result.returncode, 0)
        self.assertIn("goal.clj", result.stdout)


if __name__ == "__main__":
    unittest.main()
