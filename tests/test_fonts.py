import unicodedata
import unittest

from pipeline.render import _check_characters, _font, layout
from pipeline.timeline import Caption, ScriptError

# All modern Greek. The three left out are not characters.
GREEK = [chr(code) for code in range(0x384, 0x3CF) if code not in (0x38B, 0x38D, 0x3A2)]


def drawn(text):
    return bytes(_font(80).getmask(text))


class Greek(unittest.TestCase):
    def test_modern_greek_is_there(self):
        _check_characters("".join(GREEK))

    def test_others_are_still_refused(self):
        for character in "ᾶ😀":
            with self.subTest(character), self.assertRaisesRegex(
                    ScriptError, f"^the caption font has no character {character}$"):
                _check_characters(character)

    def test_ancient_accents_are_refused_however_they_are_written(self):
        # The font would build these from loose accents, in the wrong places.
        for text in ("ἀ", "Ὤ", "ὴ", "α\u0313"):
            with self.subTest(text):
                character = unicodedata.normalize("NFC", text)
                with self.assertRaisesRegex(ScriptError, f"no character {character}$"):
                    _check_characters(text)

    def test_the_other_way_to_write_modern_accents_works(self):
        _check_characters("\u1f71\u1f73")
        self.assertEqual(drawn("\u1f71\u1f73"), drawn("άέ"))

    def test_the_raised_dot_is_still_montserrats(self):
        self.assertEqual(drawn("A\u0387B"), drawn("A\u00b7B"))

    def test_lookalikes_share_their_shape_and_spacing(self):
        for greek, other in (("ΑΒΕΖΗΙΚΜΝΟΡΤΥΧο", "ABEZHIKMNOPTYXo"), ("ΓΠΦ", "ГПФ"),
                             ("ΪΫ", "ÏŸ"), ("ΤΑΥ", "TAY")):
            with self.subTest(greek):
                self.assertEqual(drawn(greek), drawn(other))

    def test_gamma_moves_over_alpha_as_in_cyrillic(self):
        font = _font(1000)
        greek, cyrillic = (font.getlength(pair) - sum(map(font.getlength, pair))
                           for pair in ("ΓΑ", "ГА"))
        self.assertLess(greek, 0)
        self.assertEqual(greek, cyrillic)

    def test_separate_accents_look_the_same(self):
        text = "Τι απόκρουση, Γιάννη! ΐ Ώ"
        apart = unicodedata.normalize("NFD", text)
        self.assertNotEqual(text, apart)
        self.assertEqual(drawn(text), drawn(apart))

    def test_round_letters_move_under_capitals(self):
        for pair in ("Τα", "Τε", "Γα", "Υσ"):
            with self.subTest(pair):
                font = _font(1000)
                self.assertLess(font.getlength(pair), sum(map(font.getlength, pair)))

    def test_nothing_is_cut_off(self):
        caption = Caption(0, 1, 0, "ΏΪ ξψ", "none", "center", "center")
        alpha = layout(caption, 1280, 720).image.getchannel("A")
        left, top, right, bottom = alpha.getbbox()
        self.assertGreater(min(left, top), 0)
        self.assertLess(right, alpha.width)
        self.assertLess(bottom, alpha.height)
