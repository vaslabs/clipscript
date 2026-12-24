import tempfile
import unittest
from pathlib import Path

from advanced.evaluate import evaluate
from advanced.reader import LangError, read
from advanced.video import Join, Source, Trim
from tests.test_stage import make_clip

REC = '(def rec (video "rec.mkv"))\n'


class Evaluate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.folder = Path(cls.tmp.name)
        make_clip(cls.folder / "rec.mkv")

    def run_script(self, text):
        return evaluate(read(text), self.folder)

    def test_cut_keeps_the_recording_clock(self):
        v = self.run_script(REC + "(-> rec (cut [00:01 00:05]) (cut [00:02 00:03]))")
        self.assertEqual((v.start, v.end, v.length), (2, 3, 1))
        self.assertEqual(v.made_by, Source(self.folder / "rec.mkv", 2, 1))

    def test_join_starts_a_new_clock(self):
        v = self.run_script(
            REC + "(join (cut rec [00:04 00:05]) (cut rec [00:00 00:02]))")
        self.assertEqual((v.start, v.end), (0, 3))
        self.assertIsInstance(v.made_by, Join)
        v = self.run_script(REC + "(-> (join rec rec) (cut [00:05 00:08]))")
        self.assertIsInstance(v.made_by, Trim)
        self.assertEqual((v.start, v.end, v.length), (5, 8, 3))

    def test_functions_names_and_threading(self):
        v = self.run_script(REC + """
            (def from 00:01)
            (def best [from 00:03])
            (defn part [v start end] (cut v [start end]))
            (defn both [v] (join (cut v best) (part v 00:04 00:05)))
            (-> rec both)""")
        self.assertEqual([p.made_by.start for p in v.made_by.videos], [1, 4])

    def fails(self, text, message, pos=None):
        with self.assertRaisesRegex(LangError, message) as caught:
            self.run_script(text)
        if pos:
            self.assertEqual(caught.exception.pos, pos)

    def test_script_shape(self):
        self.fails("", "makes no video")
        self.fails(REC, "makes no video")
        self.fails(REC + "rec rec", "one video", (2, 5))
        self.fails(REC + "rec (def a 1)", "one video", (2, 5))
        self.fails("[00:01 00:02]", "a range, not a video")
        self.fails(REC + "(join (def a rec))", "top level", (2, 8))

    def test_names(self):
        self.fails(REC + "(cut reck [00:01 00:02])", "unknown name reck", (2, 6))
        self.fails(REC + "(cutt rec [00:01 00:02])", "unknown step cutt.*cut\\?.*cut, .*join", (2, 2))
        self.fails(REC + "(def rec 1)", "rec is already", (2, 6))
        self.fails("(def cut 1)", "cut is already", (1, 6))
        self.fails("(defn a [join] 1)", "join is already", (1, 10))
        self.fails("(defn a [v v] 1)", "v is already", (1, 12))

    def test_not_turing_complete(self):
        self.fails("(defn a [v] (a v))", "unknown step a", (1, 14))
        self.fails("(defn a [f] (f f))", "f is not a step", (1, 14))
        self.fails("(def a cut)", "cut is a step", (1, 8))
        self.fails(REC + "(defn a [v] v) (join a)", "a is a step")

    def test_unused_functions_are_checked_too(self):
        self.fails(REC + "(defn a [v] (cut w [00:01 00:02])) rec", "unknown name w")

    def test_wrong_arguments(self):
        self.fails(REC + "(cut rec)", r"used like \(cut video \[01:10 01:25\]\)", (2, 1))
        self.fails(REC + "(-> rec (cut 00:01 00:02))", "2 arguments counting the video, but got 3")
        self.fails(REC + "(cut rec 00:01)", "a time.*used like", (2, 10))
        self.fails(REC + "(join)", "used like")
        self.fails(REC + "(rec)", "rec is not a step")
        self.fails("(defn a [v w] v) (a 1)", r"a takes 2 arguments \(v w\), but got 1", (1, 18))
        self.fails('(video "nope.mkv")', "not found", (1, 8))
        self.fails("(cut 1 [00:03 00:02])", "after the start", (1, 8))
        self.fails("(cut 1 [00:03])", "a range is", (1, 8))

    def test_range_outside_the_video(self):
        self.fails(REC + "(-> rec (cut [00:01 00:03]) (cut [00:02 00:04.5]))",
                   "00:02-00:04.5.*00:01-00:03", (2, 34))

    def test_error_inside_a_function_names_the_call(self):
        self.fails(REC + "(defn a [v] (cut v [00:01 00:09]))\n(-> rec (a))",
                   "", (2, 20))
        try:
            self.run_script(REC + "(defn a [v] (cut v [00:01 00:09]))\n(-> rec (a))")
        except LangError as error:
            self.assertRegex(error.describe("x.clj"),
                             r"^x\.clj:2:20: .* \(in a, used at 3:9\)$")

    def test_huge_scripts_are_refused(self):
        doubling = "(defn d0 [v] (join v v))\n" + "".join(
            f"(defn d{i} [v] (d{i-1} (d{i-1} v)))\n" for i in range(1, 6))
        self.fails(REC + doubling + "(d5 rec)", "at most 100")
        doubling = "(defn d0 [v] v)\n" + "".join(
            f"(defn d{i} [v] (d{i-1} (d{i-1} v)))\n" for i in range(1, 40))
        self.fails(REC + doubling + "(d39 rec)", "too long to work out")


if __name__ == "__main__":
    unittest.main()
