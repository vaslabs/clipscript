import subprocess
import tempfile
import unittest
from pathlib import Path

from tests.test_stage import ROOT, make_clip


class LongJoins(unittest.TestCase):
    """Recordings round their timestamps, which must not add up over many parts."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        make_clip(self.dir / "rec.mkv")
        self.cuts = [(i % 5 + 0.1, i % 5 + 1.1) for i in range(20)]

    def times(self, kind):
        output = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", kind, "-show_entries",
             "packet=pts_time,duration_time", "-of", "csv=p=0", str(self.dir / "out.mp4")],
            check=True, capture_output=True, text=True).stdout
        return sorted(tuple(map(float, line.split(",")[:2])) for line in output.split())

    def check(self, *command):
        result = subprocess.run([ROOT / command[0], *command[1:]], cwd=self.dir,
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        pictures = [time for time, _ in self.times("v")]
        self.assertEqual(len(pictures), 600)
        for number, time in enumerate(pictures):
            self.assertAlmostEqual(time, number / 30, delta=0.001)
        self.assertAlmostEqual(sum(self.times("a")[-1]), 20, delta=0.03)

    def test_stage(self):
        (self.dir / "cuts.txt").write_text(
            "".join(f"[00:0{a}-00:0{b}]\n" for a, b in self.cuts))
        self.check("stage.sh", "rec.mkv", "cuts.txt", "out.mp4")

    def test_simple_with_caption(self):
        lines = [f"[00:0{a}-00:0{b}]\n" for a, b in self.cuts]
        (self.dir / "clip.txt").write_text("".join(lines) + '[00:04.5-00:05] -> "Hi"\n')
        self.check("make-video.sh", "rec.mkv", "clip.txt", "out.mp4")

    def test_advanced(self):
        parts = "\n".join(f"(cut rec [00:0{a} 00:0{b}])" for a, b in self.cuts)
        (self.dir / "goal.clj").write_text(f'(def rec (video "rec.mkv"))\n(join {parts})')
        self.check("make-video.sh", "goal.clj", "out.mp4")


if __name__ == "__main__":
    unittest.main()
