import dataclasses
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

from advanced import tree
from tests.test_clj_finish import make_track
from tests.test_stage import ROOT, make_clip

SCRIPT = """(def rec (video "rec.mkv"))
(def moment [00:01 00:03])
(defn replay [v when]
  (-> v (cut when) (slow 0.5) (shake [00:01 00:01.5])))
(-> (join (replay rec moment) (cut rec [00:04 00:05]))
    (text "Again" :top-left "#fd0" [00:01 00:02])
    (music "track.wav" 0.3))
"""


def without_positions(data):
    if isinstance(data, list):
        return [without_positions(item) for item in data]
    if isinstance(data, dict):
        return {key: without_positions(value) for key, value in data.items()
                if key not in ("at", "name_at", "source")}
    return data


class AstCommand(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.media = Path(tmp.name)
        make_clip(cls.media / "rec.mkv")
        make_track(cls.media / "track.wav", 3)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for file in self.media.iterdir():
            (self.dir / file.name).symlink_to(file)

    def run_tool(self, tool, *args, folder=None):
        return subprocess.run([ROOT / tool, *args], cwd=folder or self.dir,
                              capture_output=True, text=True, timeout=60)

    def write_both(self, script):
        """Writes goal.clj and, through ast.sh, goal.ast.json."""
        (self.dir / "goal.clj").write_text(script, encoding="utf-8")
        result = self.run_tool("ast.sh", "goal.clj")
        self.assertEqual((result.returncode, result.stderr), (0, ""))
        (self.dir / "goal.ast.json").write_text(result.stdout, encoding="utf-8")
        return json.loads(result.stdout)

    def test_same_video_through_json(self):
        self.assertEqual(self.write_both(SCRIPT)["source"], "goal.clj")
        videos = []
        for name in ("goal.clj", "goal.ast.json"):
            result = self.run_tool("make-video.sh", name, f"{name}.mp4")
            self.assertEqual(result.returncode, 0, result.stderr)
            videos.append(subprocess.run(
                ["ffmpeg", "-v", "error", "-i", self.dir / f"{name}.mp4", "-f", "framemd5",
                 "-"], check=True, capture_output=True).stdout)
        self.assertEqual(videos[0], videos[1])

    def test_mistakes_name_the_script(self):
        document = self.write_both('(def rec (video "rec.mkv"))\n(cut rec [00:01 00:09])')
        result = self.run_tool("check.sh", "goal.ast.json")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stderr, self.run_tool("check.sh", "goal.clj").stderr)
        self.assertRegex(result.stderr, r"^error: goal\.clj:2:10: this range")

        (self.dir / "made.json").write_text(json.dumps(without_positions(document)))
        result = self.run_tool("check.sh", "made.json")
        self.assertEqual(result.returncode, 1)
        self.assertRegex(result.stderr, r"^error: made\.json: this range")
        self.assertNotIn("None", result.stderr)

    def test_broken_json_is_one_line(self):
        for text in ("{", '{"format": "clipscript-ast", "version": 1, "definitions": [], '
                     '"result": {"type": "loop"}}'):
            (self.dir / "x.json").write_text(text)
            result = self.run_tool("check.sh", "x.json")
            self.assertEqual(result.returncode, 1)
            self.assertRegex(result.stderr, r"^error: x\.json: [^\n]+\n$")

    def test_files_are_found_next_to_the_json(self):
        self.write_both('(video "rec.mkv")')
        with tempfile.TemporaryDirectory() as elsewhere:
            result = self.run_tool("check.sh", str(self.dir / "goal.ast.json"),
                                   folder=elsewhere)
        self.assertIn("is fine: 320x180", result.stdout)

    def test_byte_order_mark(self):
        self.write_both('(video "rec.mkv")')
        path = self.dir / "goal.ast.json"
        path.write_text("\ufeff" + path.read_text(encoding="utf-8"), encoding="utf-8")
        self.assertEqual(self.run_tool("check.sh", "goal.ast.json").returncode, 0)

    def test_broken_script_prints_nothing(self):
        (self.dir / "goal.clj").write_text("(cut")
        result = self.run_tool("ast.sh", "goal.clj")
        self.assertEqual((result.returncode, result.stdout, result.stderr),
                         (1, "", "error: goal.clj:1:1: this ( is never closed\n"))

    def test_unknown_steps_can_be_printed(self):
        (self.dir / "goal.clj").write_text("(no-such-step 1)")
        self.assertEqual(self.run_tool("ast.sh", "goal.clj").returncode, 0)

    def test_too_deep(self):
        (self.dir / "goal.clj").write_text("(zoom " * 5_000 + "1" + ")" * 5_000)
        (self.dir / "goal.json").write_text('{"a":' * 200_000)
        (self.dir / "chain.clj").write_text(
            '(-> (video "rec.mkv")' + " (mute)" * 2_000 + ")")
        for tool, name in (("ast.sh", "goal.clj"), ("check.sh", "goal.clj"),
                           ("ast.sh", "chain.clj"), ("check.sh", "chain.clj"),
                           ("check.sh", "goal.json")):
            with self.subTest((tool, name)):
                result = self.run_tool(tool, name)
                self.assertEqual(result.returncode, 1)
                self.assertRegex(result.stderr, rf"^error: {name}: .*nested too deeply\n$")

    def test_usage(self):
        for args in ((), ("clip.txt",), ("goal.clj", "x")):
            result = self.run_tool("ast.sh", *args)
            self.assertEqual(result.returncode, 1)
            self.assertIn("usage: ./ast.sh goal.clj", result.stderr)
        result = self.run_tool("make-video.sh", "rec.mkv", "goal.ast.json")
        self.assertIn("names its own recordings", result.stderr)
        self.assertIn("goal.ast.json", self.run_tool("make-video.sh", "--help").stdout)

    def test_folders_with_the_same_names_as_ours_are_ignored(self):
        self.write_both('(video "rec.mkv")')
        (self.dir / "advanced").mkdir()
        for name in ("__init__", "ast", "tree", "parser", "portable"):
            (self.dir / "advanced" / f"{name}.py").write_text("raise SystemExit('wrong')")
        (self.dir / "ast.py").write_text("raise SystemExit('wrong')")
        self.assertEqual(self.run_tool("ast.sh", "goal.clj").returncode, 0)
        self.assertEqual(self.run_tool("check.sh", "goal.ast.json").returncode, 0)


class Page(unittest.TestCase):
    """docs/ast.md, from which others should be able to work."""

    def setUp(self):
        self.page = (ROOT / "docs/ast.md").read_text(encoding="utf-8")

    def test_the_example_is_what_the_command_prints(self):
        (script,) = re.findall(r"```clojure\n(.*?)```", self.page, re.S)
        documents = [text for text in re.findall(r"```json\n(.*?)```", self.page, re.S)
                     if '"format"' in text]
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "goal.clj").write_text(script)
            result = subprocess.run([ROOT / "ast.sh", "goal.clj"], cwd=folder,
                                    capture_output=True, text=True, check=True)
        self.assertEqual([json.loads(text) for text in documents],
                         [json.loads(result.stdout)])

    def test_every_node_and_field_is_described(self):
        kinds = {"ValueDef": "value", "FunctionDef": "function"}
        for node in vars(tree).values():
            if dataclasses.is_dataclass(node) and node is not tree.Script:
                kind = kinds.get(node.__name__, node.__name__.lower())
                fields = [f.name for f in dataclasses.fields(node)
                          if f.name not in ("pos", "name_pos")]
                with self.subTest(kind):
                    (row,) = re.findall(rf"(?m)^\| `{kind}` \|.*$", self.page)
                    for field in fields:
                        self.assertIn(f"`{field}`", row)


if __name__ == "__main__":
    unittest.main()
