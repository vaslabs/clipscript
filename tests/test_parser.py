import tempfile
import unittest
from pathlib import Path

from advanced import evaluate as interpreter
from advanced import parser
from advanced.reader import LangError, read
from advanced.tree import (Call, FunctionDef, Length, Name, Number, Option, Param, Range,
                           Script, Text, Time, ValueDef)
from tests.test_stage import make_clip

REC = '(def rec (video "rec.mkv"))\n'


def parse(text):
    return parser.parse(read(text))


def names(node):
    """A tree of calls without its positions."""
    if isinstance(node, Call):
        return node.name, *map(names, node.args)
    return node.name


class Parse(unittest.TestCase):
    def test_threading_becomes_nested_calls(self):
        got = parse("(-> rec (cut [00:01 00:03]) vertical)").result
        cut = Call("cut", (Name("rec", (1, 5)),
                           Range(Time(1, (1, 15)), Time(3, (1, 21)), (1, 14))),
                   (1, 9), (1, 10))
        self.assertEqual(got, Call("vertical", (cut,), (1, 29), (1, 29)))

    def test_odd_threads_mean_what_they_did(self):
        for odd, plain in (("(-> rec)", "rec"), ("(-> rec ->)", "rec"),
                           ("(-> rec (-> (mute) vertical))", "(-> rec mute vertical)"),
                           ("(-> (-> rec mute) vertical)", "(vertical (mute rec))")):
            with self.subTest(odd):
                self.assertEqual(names(parse(odd).result), names(parse(plain).result))

    def test_definitions(self):
        script = parse('(def a 1s)\n(defn f [v w] (text v w :top))\n(f a "x" 2)')
        self.assertEqual(script, Script(
            (ValueDef("a", Length(1, (1, 8)), (1, 1), (1, 6)),
             FunctionDef("f", (Param("v", (2, 10)), Param("w", (2, 12))),
                         Call("text", (Name("v", (2, 21)), Name("w", (2, 23)),
                                       Option("top", (2, 25))), (2, 15), (2, 16)),
                         (2, 1), (2, 7))),
            Call("f", (Name("a", (3, 4)), Text("x", (3, 6)), Number(2, (3, 10))),
                 (3, 1), (3, 2))))

    def test_an_unfinished_script_has_no_result(self):
        # The interpreter says so, after any mistakes in what is there.
        self.assertIsNone(parse("(def a 1)").result)

    def test_unknown_steps_are_left_to_the_interpreter(self):
        self.assertEqual(parse("(no-such-step 1)").result.name, "no-such-step")

    def test_mistakes_of_shape(self):
        for text, message, pos in (
                ("1 2", "one video", (1, 3)),
                ("(def a)", "def is used like", (1, 1)),
                ("(defn f v v)", "defn is used like", (1, 1)),
                ("(def 1 2)", "expected a name", (1, 6)),
                ("(join (def a 1))", "top level", (1, 8)),
                ("()", "brackets are empty", (1, 1)),
                ("(->)", "-> is used like", (1, 1)),
                ("(-> a (->))", "-> is used like", (1, 7)),
                ("(-> a (-> 1))", "pass a video through", (1, 11)),
                ("(1 2)", r"name of a step after \(", (1, 2)),
                ("(-> 1 2)", "pass a video through", (1, 7)),
                ("[00:01]", "a range is two times", (1, 1)),
                ("(f ->)", "-> is a step, not a value", (1, 4))):
            with self.subTest(text):
                with self.assertRaisesRegex(LangError, message) as caught:
                    parse(text)
                self.assertEqual(caught.exception.pos, pos)


class Run(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def run_tree(self, script):
        return interpreter.Script(self.folder).run(script)

    def test_long_chains(self):
        make_clip(self.folder / "rec.mkv")
        video = self.run_tree(parse(REC + "(-> rec" + " (zoom 1.1)" * 400 + ")"))
        self.assertAlmostEqual(video.length, 6, delta=0.05)

    def test_generated_nodes_have_no_position(self):
        broken = Call("cutt", ())
        with self.assertRaises(LangError) as caught:
            self.run_tree(Script((), broken))
        self.assertRegex(caught.exception.describe("x.json"),
                         r"^x\.json: unknown step cutt")
        inside = FunctionDef("f", (), Call("join", ()))
        with self.assertRaises(LangError) as caught:
            self.run_tree(Script((inside,), Call("f", ())))
        self.assertRegex(caught.exception.describe("x.json"),
                         r"^x\.json: join needs .* \(in f\)$")


if __name__ == "__main__":
    unittest.main()
