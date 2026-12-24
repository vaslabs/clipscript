import unittest

from advanced.reader import (Keyword, LangError, Length, List, Number, String,
                             Symbol, Time, Vector, read)


class Read(unittest.TestCase):
    def test_every_kind_of_value(self):
        got = read('foo -> 2 0.5 04:05 04:09.5 01:02:03 1s 0.5s :top-left "a \\"b\\" \\\\"')
        self.assertEqual([(type(n), n.value) for n in got], [
            (Symbol, "foo"), (Symbol, "->"), (Number, 2), (Number, 0.5),
            (Time, 245), (Time, 249.5), (Time, 3723), (Length, 1), (Length, 0.5),
            (Keyword, "top-left"), (String, 'a "b" \\')])

    def test_nesting_comments_commas_and_positions(self):
        (form,) = read('; intro\n(cut rec, ; why\n  [00:01, 00:02])\n')
        self.assertIsInstance(form, List)
        self.assertEqual(form.pos, (2, 1))
        name, rec, span = form.value
        self.assertEqual((name.value, rec.pos), ("cut", (2, 6)))
        self.assertIsInstance(span, Vector)
        self.assertEqual((span.pos, span.value[1].pos), ((3, 3), (3, 11)))

    def test_text_keeps_brackets_and_semicolons(self):
        self.assertEqual(read('"(a; [b)"')[0].value, "(a; [b)")

    def test_mistakes_point_at_the_cause(self):
        for text, pos, message in (
                ("(def a 1)\n(join a", (2, 1), r"this \( is never closed"),
                # The missing ) belongs to line 1, not to the end of the file.
                ("(def a (b)\n\n(-> a (c))\n", (1, 1), r"this \( is never closed"),
                ("(a))", (1, 4), r"this \) has no matching"),
                ("(a [b)", (1, 6), r"expected \] .*1:4"),
                ('(a "b)\n"', (1, 4), "text is never closed"),
                ('"a\\n"', (1, 3), "\\\\n"),
                ("(cut {a})", (1, 6), "can't read {a}"),
                ("[00:04-00:06]", (1, 2), r"with a space: \[00:04 00:06\]"),
                ("00:61", (1, 1), "below 60")):
            with self.subTest(text):
                with self.assertRaisesRegex(LangError, message) as caught:
                    read(text)
                self.assertEqual(caught.exception.pos, pos)


if __name__ == "__main__":
    unittest.main()
