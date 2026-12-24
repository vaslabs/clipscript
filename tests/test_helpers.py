import re
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from advanced.evaluate import STEPS
from pipeline.look import still_times
from tests.test_stage import ROOT, make_clip


class Helpers(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def run_tool(self, tool, *args):
        return subprocess.run([ROOT / tool, *args], cwd=self.dir,
                              capture_output=True, text=True, timeout=60)

    def assert_fails(self, result, message):
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn(message, result.stderr)
        self.assertNotIn("Traceback", result.stderr)


class Look(Helpers):
    def test_stills_show_the_right_moments(self):
        make_clip(self.dir / "my rec.mkv")
        result = self.run_tool("look.sh", "my rec.mkv")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("320x180, 30 fps, 00:06, with sound", result.stdout)
        times = still_times(0, 6)
        self.assertEqual(len(times), 16)
        self.assertEqual(times[0], 0)
        with Image.open(self.dir / "look.jpg") as sheet:
            self.assertLessEqual(max(sheet.size), 1536)
            cell_w, cell_h = sheet.width / 4, sheet.height / 4
            for i, time in enumerate(times):
                pixel = sheet.getpixel((int((i % 4 + 0.5) * cell_w),
                                        int((i // 4 + 0.6) * cell_h)))
                self.assertEqual("rgb"[pixel.index(max(pixel))], "rgb"[int(time // 2)], time)

    def test_part_of_a_video_and_output_name(self):
        make_clip(self.dir / "rec.mkv")
        for span in ("00:04-00:06", "[00:04-00:06]"):
            result = self.run_tool("look.sh", "rec.mkv", span, "-o", "part.png")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("00:04 ", result.stdout)
            with Image.open(self.dir / "part.png") as sheet:
                pixel = sheet.convert("RGB").getpixel((sheet.width // 8, sheet.height // 8))
                self.assertEqual(max(pixel), pixel[2])

    def test_one_large_still(self):
        make_clip(self.dir / "rec.mkv")
        result = self.run_tool("look.sh", "rec.mkv", "00:04.5")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("look.jpg shows 00:04.5", result.stdout)
        with Image.open(self.dir / "look.jpg") as still:
            self.assertEqual(still.size, (320, 180))  # the video's own size, no label
            pixel = still.getpixel((5, 5))
            self.assertEqual(max(pixel), pixel[2])
        self.assert_fails(self.run_tool("look.sh", "rec.mkv", "00:07"), "00:06")

    def test_times_do_not_cover_the_picture(self):
        make_clip(self.dir / "rec.mkv")
        self.run_tool("look.sh", "rec.mkv", "-o", "look.png")
        with Image.open(self.dir / "look.png") as sheet:
            cell = sheet.height // 4
            strip = cell - 216
            self.assertGreater(strip, 15)
            for x in range(0, 380, 5):
                red, green, blue = sheet.getpixel((x, strip + 4))
                self.assertTrue(red > 200 and green < 60, (x, red, green, blue))

    def test_vertical_and_very_short_videos(self):
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                        "color=red:s=180x320:r=30:d=0.1", str(self.dir / "v.mp4")], check=True)
        result = self.run_tool("look.sh", "v.mp4")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("no sound", result.stdout)
        with Image.open(self.dir / "look.jpg") as sheet:
            self.assertLessEqual(max(sheet.size), 1536)

    def test_mistakes(self):
        make_clip(self.dir / "rec.mkv")
        self.assert_fails(self.run_tool("look.sh", "nope.mkv"), "not found")
        self.assert_fails(self.run_tool("look.sh", "rec.mkv", "00:04-00:09"), "00:06")
        self.assert_fails(self.run_tool("look.sh", "rec.mkv", "4-6"), "time range")
        self.assert_fails(self.run_tool("look.sh", "rec.mkv", "-o", "rec.mkv"), ".jpg or .png")


class AnyFolder(Helpers):
    def test_folders_with_the_same_names_as_ours_are_ignored(self):
        make_clip(self.dir / "rec.mkv")
        (self.dir / "goal.clj").write_text('(cut (video "rec.mkv") [00:00 00:00.2])')
        for name in ("advanced", "pipeline"):
            (self.dir / name).mkdir()
            for file in ("__init__", "make", "check", "steps", "look", "share", "evaluate"):
                (self.dir / name / f"{file}.py").write_text("raise SystemExit('wrong code')")
        for file in ("make_video", "json", "PIL"):
            (self.dir / f"{file}.py").write_text("raise SystemExit('wrong code')")
        for tool, *args in (("make-video.sh", "goal.clj"), ("check.sh", "goal.clj"),
                            ("steps.sh",), ("look.sh", "rec.mkv"),
                            ("share-extension.sh", "--help")):
            with self.subTest(tool):
                result = self.run_tool(tool, *args)
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_no_progress_lines_when_nobody_is_watching(self):
        make_clip(self.dir / "rec.mkv")
        (self.dir / "goal.clj").write_text('(cut (video "rec.mkv") [00:00 00:01])')
        self.assertEqual(self.run_tool("make-video.sh", "goal.clj").stderr, "")


class Check(Helpers):
    def test_reports_the_result_without_making_it(self):
        make_clip(self.dir / "rec.mkv")
        (self.dir / "goal.clj").write_text(
            '(-> (video "rec.mkv") (cut [00:01 00:03]) (slow 0.5) vertical)')
        result = self.run_tool("check.sh", "goal.clj")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("goal.clj is fine: 1080x1920, 30 fps, 00:04, with sound",
                      result.stdout)
        self.assertEqual(list(self.dir.glob("*.mp4")), [])

    def test_mistakes(self):
        (self.dir / "goal.clj").write_text('(video "nope.mkv")')
        self.assert_fails(self.run_tool("check.sh", "goal.clj"), "goal.clj:1:8: ")
        self.assert_fails(self.run_tool("check.sh", "clip.txt"), ".clj")
        self.assert_fails(self.run_tool("check.sh"), "check.sh goal.clj")


class Steps(Helpers):
    def test_every_step_is_listed_and_in_the_readme(self):
        result = self.run_tool("steps.sh")
        self.assertEqual(result.returncode, 0, result.stderr)
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        for name, step in STEPS.items():
            if step.extension:
                continue  # they describe themselves in steps.sh
            with self.subTest(name):
                self.assertIn(step.usage, result.stdout)
                self.assertIn(step.about, result.stdout)
                self.assertGreater(len(step.about), 10)
                self.assertRegex(readme, rf"(?m)^\| `\({re.escape(name)}[ )]")
        for option in (":top-left", ":typewriter", ":small"):
            self.assertIn(option, result.stdout)


if __name__ == "__main__":
    unittest.main()
