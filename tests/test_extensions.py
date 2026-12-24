import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from advanced.evaluate import STEPS, load_extensions
from tests.test_stage import ROOT, frames, make_clip

GOOD = '''
from advanced.extension import Used, Video, extension, filtered

@extension(
    usage="(tint video)",
    about="Makes everything green.",
    example="(-> rec tint)",
    uses=[%s])
def tint(call):
    (video,) = call.take(Video)
    %s
'''
GREEN = 'return filtered(video, picture="lutrgb=r=0:g=200:b=0")'


class Personal(unittest.TestCase):
    """Extensions in someone's own folder."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.extensions = self.dir / "personal"
        self.extensions.mkdir()
        make_clip(self.dir / "rec.mkv")

    def add(self, name, uses="", body=GREEN, text=None):
        (self.extensions / name).write_text(text or GOOD % (uses, body))

    def run_tool(self, tool, script='(-> (video "rec.mkv") (cut [00:00 00:00.5]) tint)'):
        (self.dir / "goal.clj").write_text(script)
        return subprocess.run(
            [ROOT / tool, *([] if tool == "steps.sh" else ["goal.clj"])], cwd=self.dir,
            env={**os.environ, "INSTAGRAMMER_EXTENSIONS": str(self.extensions)},
            capture_output=True, text=True, timeout=60)

    def assert_fails(self, message, *script):
        result = self.run_tool("check.sh", *script)
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertRegex(result.stderr, message)
        self.assertNotIn("Traceback", result.stderr)

    def test_works_as_soon_as_the_file_is_there(self):
        self.add("tint.py", 'Used("Some Library", "https://example.org/lib", "MIT")')
        result = self.run_tool("make-video.sh")
        self.assertEqual(result.returncode, 0, result.stderr)
        for r, g, b in frames(self.dir / "final.mp4"):
            self.assertTrue(r < 20 and g > 180 and b < 20, (r, g, b))
        steps = self.run_tool("steps.sh").stdout
        for text in ("(tint video)", "Makes everything green.", "(-> rec tint)",
                     "Some Library (MIT), https://example.org/lib"):
            self.assertIn(text, steps)

    def test_licences(self):
        for uses, message in (
                ('Used("Lib", "https://example.org", "GPL-3.0")', "Lib.*GPL-3.0.*decide"),
                ('Used("Lib", "https://example.org", "")', "Lib.*no licence.*decide"),
                ('Used("Lib", "somewhere", "MIT")', "Lib.*https://")):
            with self.subTest(uses):
                self.add("tint.py", uses)
                self.assert_fails(f"goal.clj:1:.*tint can't be used: .*{message}")
        self.add("tint.py", 'Used("Lib", "https://example.org", "GPL-3.0", '
                            'approved="Internal use only, agreed with Sam")')
        self.assertEqual(self.run_tool("check.sh").returncode, 0)

    def test_descriptions_are_required(self):
        for missing, message in (("about", "about"), ("example", "example"),
                                 ("usage", "usage"), ("uses", "uses")):
            with self.subTest(missing):
                text = "\n".join(line for line in (GOOD % ("", GREEN)).splitlines()
                                 if not line.strip().startswith(f"{missing}="))
                if missing == "uses":
                    text = text.replace('example="(-> rec tint)",', 'example="(-> rec tint)")')
                self.add("tint.py", text=text)
                self.assert_fails(f"tint can't be used: .*{message}")

    def test_a_broken_one_only_affects_scripts_that_use_it(self):
        self.add("tint.py", text="import nothing_like_this\n")
        self.assertEqual(self.run_tool("check.sh", '(video "rec.mkv")').returncode, 0)
        self.assert_fails("tint can't be used: .*nothing_like_this")
        self.assertIn("tint can't be used", self.run_tool("steps.sh").stdout)

    def test_mistakes_inside_an_extension_are_reported_at_the_step(self):
        self.add("tint.py", body="return 1 / 0")
        self.assert_fails("goal.clj:1:.*tint failed: .*division")
        self.add("tint.py", body='from advanced.extension import ScriptError\n'
                                 '    raise ScriptError("too green")')
        self.assert_fails("goal.clj:1:.*too green")
        self.add("tint.py", body="return 5")
        self.assert_fails("tint failed: .*video")

    def test_names(self):
        self.add("cut.py", text=(GOOD % ("", GREEN)).replace("tint", "cut"))
        self.assertEqual(self.run_tool("check.sh", '(cut (video "rec.mkv") [00:00 00:01])')
                         .returncode, 0)
        # A script's own names win, so that a new extension can't break old scripts.
        self.add("tint.py")
        for script in ('(defn tint [v] (cut v [00:00 00:01])) (tint (video "rec.mkv"))',
                       '(def tint (video "rec.mkv")) tint',
                       '(defn a [tint] tint) (a (video "rec.mkv"))'):
            with self.subTest(script):
                result = self.run_tool("check.sh", script)
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_replacing_one_after_use_can_not_make_a_loop(self):
        self.add("tint.py")
        self.assert_fails("goal.clj:2:7: the name tint is already used",
                          '(defn a [v] (tint v))\n(defn tint [v] (a v))\n'
                          '(tint (video "rec.mkv"))')


class Shared(unittest.TestCase):
    """What every extension in the repository has to have."""

    def extensions(self):
        load_extensions()
        names = [p.stem for p in sorted((ROOT / "extensions").glob("[!_]*.py"))]
        self.assertGreater(len(names), 1)
        return names

    def test_loads_and_has_its_own_test(self):
        for stem in self.extensions():
            with self.subTest(stem):
                step = STEPS[stem.replace("_", "-")]
                self.assertEqual(step.problem, "")
                self.assertTrue((ROOT / f"tests/test_ext_{stem}.py").exists(),
                                f"add tests/test_ext_{stem}.py")

    def test_examples_work(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            make_clip(folder / "recording.mkv")
            Image.new("RGBA", (64, 32), (255, 255, 255, 255)).save(folder / "picture.png")
            for stem in self.extensions():
                with self.subTest(stem):
                    (folder / "goal.clj").write_text(
                        '(def rec (video "recording.mkv"))\n'
                        + STEPS[stem.replace("_", "-")].example)
                    result = subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=folder,
                                            capture_output=True, text=True, timeout=60)
                    self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
