import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

from tests.test_clj_finish import make_track
from tests.test_stage import ROOT

SKILL = ROOT / "skills/video-editing"


class Skill(unittest.TestCase):
    def setUp(self):
        self.text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        self.extending = (SKILL / "references/extending.md").read_text(encoding="utf-8")

    def test_front_matter(self):
        front = self.text.split("---\n")[1]
        self.assertIn(f"name: {SKILL.name}\n", front)
        description = re.search(r'description: "(.*)"\n', front)[1]
        self.assertTrue(description.startswith("Use when"))
        self.assertLess(len(description), 1024)

    def test_everything_it_mentions_exists(self):
        for name in set(re.findall(r"[\w-]+\.sh", self.text + self.extending)):
            self.assertTrue((ROOT / name).is_file(), name)
        for path in set(re.findall(r"TOOL/([\w/.-]+\.(?:py|sh))", self.text + self.extending)):
            self.assertTrue((ROOT / path).is_file(), path)
        for path in re.findall(r"\]\((references/[\w.]+)\)", self.text):
            self.assertTrue((SKILL / path).is_file(), path)

    def test_its_example_works(self):
        (example,) = re.findall(r"```clojure\n(.*?)```", self.text, re.S)
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                            "color=red:s=320x180:r=10:d=300", str(folder / "match.mkv")],
                           check=True)
            make_track(folder / "track.wav", 5)
            (folder / "goal.clj").write_text(example.replace("track.mp3", "track.wav"))
            result = subprocess.run([ROOT / "check.sh", "goal.clj"], cwd=folder,
                                    capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_plugin_files(self):
        plugin = json.loads((ROOT / ".claude-plugin/plugin.json").read_text())
        market = json.loads((ROOT / ".claude-plugin/marketplace.json").read_text())
        (entry,) = market["plugins"]
        self.assertEqual((entry["name"], entry["source"]), (plugin["name"], "./"))
        # Without a version, every commit reaches people as an update.
        self.assertNotIn("version", plugin)
        self.assertNotIn("version", entry)


if __name__ == "__main__":
    unittest.main()
