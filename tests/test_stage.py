import subprocess
import tempfile
import unittest
from pathlib import Path

from pipeline.media import probe

ROOT = Path(__file__).resolve().parent.parent


def make_clip(path, audio=True):
    """Six seconds at 30 fps: two each of red, green and blue."""
    cmd = ["ffmpeg", "-v", "error", "-y"]
    for colour in ("red", "lime", "blue"):
        cmd += ["-f", "lavfi", "-i", f"color={colour}:s=320x180:r=30:d=2"]
    if audio:
        cmd += ["-f", "lavfi", "-i", "sine=d=6"]
    cmd += ["-filter_complex", "[0][1][2]concat=n=3[v]", "-map", "[v]"]
    if audio:
        cmd += ["-map", "3:a"]
    subprocess.run(cmd + [str(path)], check=True)


def frames(path):
    """Every frame averaged down to a single RGB pixel."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-vf", "scale=1:1:flags=area",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True, capture_output=True).stdout
    return [tuple(raw[i:i + 3]) for i in range(0, len(raw), 3)]


def dominant(pixel):
    return "rgb"[pixel.index(max(pixel))]


class Stage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.source = self.dir / "my recording 12-31.mkv"
        self.cuts = self.dir / "cuts.txt"
        self.out = self.dir / "staged.mp4"

    def run_stage(self, *args):
        args = args or (self.source, self.cuts)
        return subprocess.run([ROOT / "stage.sh", *map(str, args)],
                              cwd=self.dir, capture_output=True, text=True)

    def test_joins_cuts_in_listed_order_frame_accurately(self):
        make_clip(self.source)
        self.cuts.write_text("[00:04.5-00:05.5]\n[00:00.5-00:01]\n[00:02-00:03]\n")
        result = self.run_stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        colours = "".join(map(dominant, frames(self.out)))
        self.assertEqual(colours, "b" * 30 + "r" * 15 + "g" * 30)
        info = probe(self.out)
        self.assertTrue(info.has_audio)
        self.assertAlmostEqual(info.duration, 2.5, delta=0.05)
        self.assertEqual((info.width, info.height), (320, 180))

    def test_recording_without_sound(self):
        make_clip(self.source, audio=False)
        self.cuts.write_text("[00:00-00:01]\n[00:04-00:05]\n")
        result = self.run_stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(frames(self.out)), 60)
        self.assertFalse(probe(self.out).has_audio)

    def test_custom_output_name(self):
        make_clip(self.source)
        self.cuts.write_text("[00:00-00:01]\n")
        result = self.run_stage(self.source, self.cuts, self.dir / "a b.mp4")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.dir / "a b.mp4").exists())

    def assert_fails_cleanly(self, result, message):
        self.assertEqual(result.returncode, 1)
        self.assertRegex(result.stderr, message)
        self.assertNotIn("Traceback", result.stderr)

    def test_bad_input_keeps_previous_output(self):
        make_clip(self.source)
        self.out.write_text("earlier result")
        self.cuts.write_text("[00:00-00:01]\n[00:05-00:09]\n")
        self.assert_fails_cleanly(self.run_stage(), r"cuts\.txt:2: ")
        self.assertEqual(self.out.read_text(), "earlier result")

    def test_never_overwrites_the_recording(self):
        make_clip(self.source)
        before = self.source.read_bytes()
        self.cuts.write_text("[00:00-00:01]\n")
        self.assert_fails_cleanly(
            self.run_stage(self.source, self.cuts, self.source), "overwrite")
        self.assertEqual(self.source.read_bytes(), before)

    def test_missing_files(self):
        self.cuts.write_text("[00:00-00:01]\n")
        self.assert_fails_cleanly(self.run_stage(), "my recording")
        make_clip(self.source)
        self.assert_fails_cleanly(
            self.run_stage(self.source, self.dir / "nope.txt"), "nope.txt")


if __name__ == "__main__":
    unittest.main()
