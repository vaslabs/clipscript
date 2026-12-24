import io
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from tests.test_stage import ROOT, make_clip


def make(folder, script):
    (folder / "goal.clj").write_text(f'(def rec (video "rec.mkv"))\n{script}')
    return subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=folder,
                          capture_output=True, text=True, timeout=60)


class Logo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        make_clip(self.dir / "rec.mkv")
        # White, with a see-through left half.
        image = Image.new("RGBA", (100, 50), (0, 0, 0, 0))
        image.paste((255, 255, 255, 255), (50, 0, 100, 50))
        image.save(self.dir / "it's a logo.png")

    def still(self, script, time):
        result = make(self.dir, script)
        self.assertEqual(result.returncode, 0, result.stderr)
        png = subprocess.run(
            ["ffmpeg", "-v", "error", "-ss", str(time), "-i", str(self.dir / "final.mp4"),
             "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"],
            check=True, capture_output=True).stdout
        return Image.open(io.BytesIO(png)).convert("RGB")

    def test_size_place_and_transparency_until_the_end(self):
        image = self.still('(-> rec (cut [00:00 00:01]) (logo "it\'s a logo.png" 0.25))', 0.95)
        white = [(x, y) for x in range(320) for y in range(180)
                 if min(image.getpixel((x, y))) > 200]
        left, right = min(x for x, _ in white), max(x for x, _ in white)
        top, bottom = min(y for _, y in white), max(y for _, y in white)
        self.assertAlmostEqual(right - left, 40, delta=3)  # half of a quarter of 320
        self.assertAlmostEqual(bottom - top, 40, delta=3)
        self.assertTrue(290 < right < 315 and 3 < top < 25, (right, top))

    def test_two_logos_at_chosen_positions(self):
        image = self.still('(-> rec (cut [00:00 00:01]) (logo "it\'s a logo.png" :bottom-left)'
                           ' (logo "it\'s a logo.png" 0.5 :center))', 0.5)
        self.assertGreater(min(image.getpixel((200, 90))), 200)
        self.assertGreater(min(image.getpixel((42, 160))), 200)

    def test_mistakes(self):
        for script, message in (
                ('(logo rec "nope.png")', "goal.clj:2:11: .*not found"),
                ('(logo rec "it\'s a logo.png" 2)', "goal.clj:2:29: .*between"),
                ('(logo rec "it\'s a logo.png" :botom)', "did you mean :bottom")):
            with self.subTest(script):
                result = make(self.dir, script)
                self.assertEqual(result.returncode, 1)
                self.assertRegex(result.stderr, message)


if __name__ == "__main__":
    unittest.main()
