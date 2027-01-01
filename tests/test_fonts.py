import unicodedata
import unittest
from dataclasses import replace

from pipeline.fonts import FONTS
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


class Others(unittest.TestCase):
    OTHERS = "narrow", "comic", "classic", "retro"

    def test_the_names(self):
        self.assertEqual(tuple(FONTS), ("montserrat", *self.OTHERS))

    def test_all_have_greek_however_accents_are_written(self):
        for name in self.OTHERS:
            for form in ("NFC", "NFD"):
                with self.subTest(name, form=form):
                    text = unicodedata.normalize(form, "".join(GREEK) + "Très Ещё 90+3")
                    self.assertIsNone(FONTS[name].missing(text))

    def test_what_is_missing_is_named_with_its_font(self):
        for name, text, message in (
                ("comic", "GOAL 🎉", "the font Comic has no character 🎉"),
                ("retro", "τᾶν", "the font Retro has no character ᾶ"),
                ("narrow", "你", "the font Narrow has no character 你")):
            with self.subTest(name), self.assertRaisesRegex(ScriptError, f"^{message}$"):
                layout(Caption(0, 1, 0, text, "none", "center", "center", font=name), 1280, 720)

    def test_invisible_characters_are_no_problem(self):
        for name in self.OTHERS:
            with self.subTest(name):
                self.assertIsNone(FONTS[name].missing("a\u200db\ufe0f\u00ad\u200b c\u00a0d"))

    def test_each_looks_different_and_all_fit(self):
        caption = Caption(0, 1, 0, "ΓΚΟΛ! What a save", "none", "center", "center")
        drawings = {name: layout(replace(caption, font=name), 1280, 720) for name in FONTS}
        self.assertEqual(len({one.image.tobytes() for one in drawings.values()}), 5)
        for name, one in drawings.items():
            left, top, right, bottom = one.image.getchannel("A").getbbox()
            with self.subTest(name):
                self.assertGreater(min(left, top), 0)
                self.assertLess(right, one.image.width)
                self.assertLess(bottom, one.image.height)

    def test_retro_is_smaller(self):
        caption = Caption(0, 1, 0, "A", "none", "center", "center")
        sizes = [layout(replace(caption, font=name), 1000, 1000).style["font"].size
                 for name in ("comic", "retro")]
        self.assertEqual(sizes, [75, 52])
