import tempfile
import unittest
from pathlib import Path

from pipeline.timeline import (Range, ScriptError, check_within, parse_cuts,
                               parse_range)


class ParseRange(unittest.TestCase):
    def test_accepted_forms(self):
        for text, expected in {
            "[00:02-00:05]": (2, 5),
            "[ 00:02 - 00:05 ]": (2, 5),
            "[04:02-04:09.5]": (242, 249.5),
            "[01:00:00-01:00:01.25]": (3600, 3601.25),
            "[90:00-90:01]": (5400, 5401),
        }.items():
            with self.subTest(text):
                self.assertEqual(parse_range(text), expected)

    def test_rejected_forms(self):
        for text in ["", "00:02-00:05", "[00:02]", "[2-5]", "[00:61-00:62]",
                     "[01:60:00-01:61:00]", "[00:05-00:02]", "[00:05-00:05]",
                     "[00:02-00:05] extra"]:
            with self.subTest(text), self.assertRaises(ScriptError):
                parse_range(text)


class ParseCuts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "cuts.txt"

    def test_keeps_order_and_skips_comments_and_blanks(self):
        self.path.write_text("# intro\n\n[00:04-00:05]\r\n  [00:00-00:01]  \n")
        self.assertEqual(parse_cuts(self.path),
                         [Range(4, 5, 3), Range(0, 1, 4)])

    def test_error_names_file_and_line(self):
        self.path.write_text("[00:00-00:01]\noops\n")
        with self.assertRaisesRegex(ScriptError, r"cuts\.txt:2: "):
            parse_cuts(self.path)

    def test_empty_file_is_an_error(self):
        self.path.write_text("# nothing\n")
        with self.assertRaises(ScriptError):
            parse_cuts(self.path)

    def test_range_past_the_end_names_the_line(self):
        with self.assertRaisesRegex(ScriptError, r"cuts\.txt:7: .*00:06"):
            check_within([Range(5, 7, 7)], 6.0, self.path)
        check_within([Range(5, 6, 1)], 6.0, self.path)


if __name__ == "__main__":
    unittest.main()
