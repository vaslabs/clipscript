import json
import unittest

from advanced import parser
from advanced.portable import dumps, loads
from advanced.reader import read
from advanced.tree import Call, Name, Number, Script
from pipeline.timeline import ScriptError

SCRIPT = r'''
(def rec (video "my \"rec\" \\ é.mkv")) ; a comment
(def moment [00:01 01:02:03.25])
(defn replay [v when speed!]
  (-> v (cut when) (slow speed!) ->))
(defn same [] rec)
(-> (join (replay rec moment 0.5) (same))
    (text "Again" [00:01 00:02] :top-left)
    (fade-out 1.5s))
'''


def parse(text):
    return parser.parse(read(text))


def document(result, **fields):
    return json.dumps({"format": "clipscript-ast", "version": 1, "definitions": [],
                       "result": result, **fields})


class Portable(unittest.TestCase):
    def test_exact_form(self):
        self.assertEqual(json.loads(dumps(parse("(mute rec)"))), {
            "format": "clipscript-ast", "version": 1, "definitions": [],
            "result": {"type": "call", "name": "mute", "at": [1, 1], "name_at": [1, 2],
                       "args": [{"type": "name", "name": "rec", "at": [1, 7]}]}})

    def test_exact_form_of_definitions(self):
        self.assertEqual(
            json.loads(dumps(parse("(def a 1s)\n(defn f [v] v)")))["definitions"],
            [{"type": "value", "name": "a", "at": [1, 1], "name_at": [1, 6],
              "value": {"type": "length", "seconds": 1, "at": [1, 8]}},
             {"type": "function", "name": "f", "at": [2, 1], "name_at": [2, 7],
              "params": [{"type": "param", "name": "v", "at": [2, 10]}],
              "body": {"type": "name", "name": "v", "at": [2, 13]}}])

    def test_every_form_survives(self):
        script = parse(SCRIPT)
        self.assertEqual(loads(dumps(script)), script)
        named = Script(script.definitions, script.result, "goal.clj")
        self.assertEqual(loads(dumps(named)), named)

    def test_an_unfinished_script_survives(self):
        self.assertEqual(loads(dumps(parse("(def a 1)"))), parse("(def a 1)"))

    def test_generated_nodes_need_no_position(self):
        script = Script((), Call("mute", (Name("rec"),)))
        self.assertNotIn('"at"', dumps(script))
        self.assertEqual(loads(dumps(script)), script)

    def test_long_chains_survive(self):
        script = parse("(-> rec" + " (zoom 1.1)" * 400 + ")")
        self.assertEqual(dumps(loads(dumps(script))), dumps(script))

    def test_whole_numbers_and_extra_fields(self):
        got = loads(document({"type": "number", "value": 2, "note": "mine"})).result
        self.assertEqual((got, type(got.value)), (Number(2.0), float))

    def test_broken_documents(self):
        call = {"type": "call", "name": "f", "args": []}
        for text, message in (
                ("{", "not valid JSON"),
                ("[]", "not a Clipscript syntax tree"),
                ("{}", "not a Clipscript syntax tree"),
                ('{"format": "clipscript-ast", "version": 2}', "version 2.*version 1"),
                ('{"format": "clipscript-ast", "version": 1}', "definitions is missing"),
                ('{"format": "clipscript-ast", "version": 1, "definitions": []}',
                 "result is missing"),
                (document(None, source="a\nb"), "source has to be"),
                (document(None, definitions=[call]), r"definitions\[0\]: unknown type call"),
                (document(None, definitions=[{"type": "function", "name": "f",
                                              "params": [], "body": {**call, "args": [1]}}]),
                 r"definitions\[0\]\.body\.args\[0\]: this has to be a node"),
                (document({"type": "loop"}), "result: unknown type loop"),
                (document({"type": ["a"]}), "result: unknown type"),
                (document({}), "result: type is missing"),
                (document({"type": "call", "name": "mute"}), "result: args is missing"),
                (document({**call, "args": 1}), "result: args has to be a list"),
                (document({**call, "name": "a b"}), "result: name has to be a name"),
                (document({"type": "option", "value": ":top"}), "without its colon"),
                (document({**call, "args": [{"type": "number", "value": "2"}]}),
                 r"result\.args\[0\]: value has to be a number"),
                (document({"type": "number", "value": True}), "has to be a number"),
                (document({"type": "number", "value": float("inf")}), "has to be a number"),
                (document({"type": "number", "value": 10 ** 400}), "has to be a number"),
                ('{"a": ' + "1" * 5000 + "}", "not valid JSON"),
                (document({"type": "time", "seconds": -1}), "can't be negative"),
                (document({"type": "text", "value": 1}), "value has to be text"),
                (document({"type": "text", "value": "a\nb"}), "line break"),
                (document({"type": "text", "value": "\ud800"}), "valid text"),
                (document({"type": "name", "name": "a", "at": [0, 1]}), "at has to be"),
                (document({**call, "name_at": "1:2"}), "name_at has to be")):
            with self.subTest(text[:150]):
                with self.assertRaisesRegex(ScriptError, message) as caught:
                    loads(text)
                self.assertNotIn("\n", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
