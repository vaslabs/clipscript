import subprocess
import tempfile
import unittest
from pathlib import Path

from pipeline.media import probe
from tests.test_stage import ROOT, dominant, frames, make_clip


class CljVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / "clips").mkdir()
        self.script = self.dir / "clips" / "my goal.clj"

    def make(self, script, *output):
        self.script.write_text(script)
        return subprocess.run([ROOT / "make-video.sh", "clips/my goal.clj", *output],
                              cwd=self.dir, capture_output=True, text=True)

    def colours(self, path):
        return "".join(map(dominant, frames(path)))

    def test_cut_and_join_from_the_script_folder(self):
        make_clip(self.dir / "clips" / "my rec.mkv")
        result = self.make('(def rec (video "my rec.mkv"))\n'
                           "(join (cut rec [00:04.5 00:05.5])\n"
                           "      (cut rec [00:00.5 00:01])\n"
                           "      (cut rec [00:02 00:03]))")
        self.assertEqual(result.returncode, 0, result.stderr)
        final = self.dir / "final.mp4"
        self.assertEqual(self.colours(final), "b" * 30 + "r" * 15 + "g" * 30)
        self.assertTrue(probe(final).has_audio)
        self.assertAlmostEqual(probe(final).duration, 2.5, delta=0.05)

    def test_cutting_a_joined_video_is_frame_accurate(self):
        make_clip(self.dir / "clips" / "rec.mkv")
        result = self.make('(def rec (video "rec.mkv"))\n'
                           "(-> (join (cut rec [00:00 00:01]) (cut rec [00:04 00:05]))\n"
                           "    (cut [00:00.7 00:01.4]))", "out.mp4")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.colours(self.dir / "out.mp4"), "r" * 9 + "b" * 12)

    def test_joining_different_recordings(self):
        make_clip(self.dir / "clips" / "a.mkv", audio=False)
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                        "color=lime:s=200x200:r=25:d=1", "-f", "lavfi", "-i",
                        "sine=d=1:r=22050", str(self.dir / "clips" / "b.mkv")], check=True)
        result = self.make('(join (cut (video "a.mkv") [00:00 00:01]) (video "b.mkv"))')
        self.assertEqual(result.returncode, 0, result.stderr)
        final = self.dir / "final.mp4"
        info = probe(final)
        self.assertEqual((info.width, info.height, info.has_audio), (320, 180, True))
        self.assertAlmostEqual(info.duration, 2, delta=0.05)
        self.assertEqual(self.colours(final), "r" * 30 + "g" * 30)
        # Black bars: the average is well below full green.
        self.assertLess(frames(final)[-1][1], 180)

    def test_mistakes(self):
        make_clip(self.dir / "clips" / "rec.mkv")
        final = self.dir / "final.mp4"
        final.write_text("earlier result")
        result = self.make('(cut (video "rec.mkv")\n  [00:01 00:09])')
        self.assertEqual(result.returncode, 1)
        self.assertIn("clips/my goal.clj:2:3: ", result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertEqual(final.read_text(), "earlier result")
        result = self.make('(video "rec.mkv")', "clips/rec.mkv")
        self.assertEqual(result.returncode, 1)
        self.assertIn("overwrite", result.stderr)


if __name__ == "__main__":
    unittest.main()
