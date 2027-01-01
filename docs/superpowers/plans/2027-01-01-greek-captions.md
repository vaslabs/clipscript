# Greek Captions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Greek captions work in the default font, drawn the same by the command line and Studio, while every existing caption stays as it is.

**Architecture:** A build script adds Greek to `assets/fonts/Montserrat-Bold.otf`, which both tools already use, so neither needs new drawing code. Studio's ready-made lists of characters and widths are generated again from it.

**Tech Stack:** Python 3.14, Pillow 12, fontTools 4.69.1 (only to build the font), TypeScript, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2027-01-01-caption-fonts-design.md`, step 1 of its "Order of work". The choice of five fonts and font files get plans of their own.

## Global Constraints

- Every existing character, its width, kerning and ligatures stay as they are.
- Covers every assigned character from U+0384 to U+03CE (all but U+038B, U+038D, U+03A2). Ones that Montserrat has stay.
- Α Β Ε Ζ Η Ι Κ Μ Ν Ο Ρ Τ Υ Γ Π Φ ο Ϊ Ϋ use Montserrat's own shapes. The rest is Open Sans, wght 700, wdth 100, scaled only from its units to Montserrat's.
- `requirements.txt` doesn't change. The font keeps its file name, which Studio and its tests rely on.
- Ancient Greek accents and emoji are still refused, with today's message.
- Commits are signed with the user's key. If it can't be reached, say so; don't bypass it. Never push. Commit no media.
- Work in `.worktrees/fonts`, on `caption-fonts`. One Chrome test run at a time.

## Review Focus

- Text pasted from a Mac, with accents as separate characters (α + U+0301): looks and measures like ά. (Task 1)
- Greek and Latin in one line, such as `ΓΚΟΛ by Γιάννης 2-1`: no odd gaps, same line breaks in both tools. (Tasks 1, 2)
- Long Greek texts near the limit: Studio never accepts what the command line refuses. (Task 2)
- Accented capitals at the top edge (Ώ, Ϊ) and low letters at the bottom (ξ, ψ): nothing is cut off. (Task 1)
- An ancient Greek accent (ᾶ): still refused, by name, in both tools. (Tasks 1, 2)

---

### Task 1: The font, and the command line

**Files:**
- Create: `assets/fonts/build/add_greek.py`, `assets/fonts/build/README.md`, `assets/fonts/OpenSans-OFL.txt`, `tests/test_fonts.py`
- Modify: `assets/fonts/Montserrat-Bold.otf`, `.gitignore`

**Interfaces:**
- Produces: the same font path with Greek in it. `add_greek.py MONTSERRAT OPEN_SANS OUTPUT` builds it.

- [ ] **Step 1: Write the failing tests** in `tests/test_fonts.py`, using `pipeline.render`'s `_font`, `_check_characters` and `layout`:

```python
GREEK = [chr(code) for code in range(0x384, 0x3CF) if code not in (0x38B, 0x38D, 0x3A2)]

def test_modern_greek_is_there(self):
    _check_characters("".join(GREEK))

def test_others_are_still_refused(self):
    for character in "ᾶ😀":
        with self.subTest(character), self.assertRaisesRegex(
                ScriptError, f"^the caption font has no character {character}$"):
            _check_characters(character)

def test_lookalikes_share_their_shape_and_spacing(self):
    for greek, other in (("ΑΒΕΖΗΙΚΜΝΟΡΤΥο", "ABEZHIKMNOPTYo"), ("ΓΠΦ", "ГПФ"), ("ΓΑ", "ГА"), ("ΤΑΥ", "TAY")):
        with self.subTest(greek):
            self.assertEqual(bytes(_font(80).getmask(greek)), bytes(_font(80).getmask(other)))

def test_separate_accents_look_the_same(self):
    text = "Τι απόκρουση, Γιάννη! ΐ Ώ"
    apart = unicodedata.normalize("NFD", text)
    self.assertNotEqual(text, apart)
    self.assertEqual(bytes(_font(80).getmask(text)), bytes(_font(80).getmask(apart)))

def test_round_letters_move_under_capitals(self):
    for pair in ("Τα", "Τε", "Γα", "Υσ"):
        with self.subTest(pair):
            self.assertLess(_font(1000).getlength(pair), sum(map(_font(1000).getlength, pair)))
```

Also `test_nothing_is_cut_off`: lay out `Caption(0, 1, 0, "ΏΪ ξψ", "none", "center", "center")` at 1280x720. The outermost row and column on every side of `sprite.image` must be fully transparent, and the picture must not be empty.

- [ ] **Step 2: Run** `./test.sh tests.test_fonts -v`. Expected: the Greek tests fail with "the caption font has no character"; `test_others_are_still_refused` passes.

- [ ] **Step 3: Get the sources**, each in a new folder in the scratchpad, and check them:
  - Montserrat: `git show eaf8e55:assets/fonts/Montserrat-Bold.otf`, sha256 `7869c1657888d7d9ba60fa243a37ffbc6b0eb316b1a93044bb1e07ba6ec169a8`
  - Open Sans: `ofl/opensans/OpenSans[wdth,wght].ttf` from `google/fonts` at `8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5`, sha256 `36643644f318a812aab2d2ed3bb98f8cf0872527f835fe9398d95fe6b9adb878`
  - Its `OFL.txt` from the same commit becomes `assets/fonts/OpenSans-OFL.txt`. Read it in full: no reserved font name. `.gitignore` gets `!assets/fonts/*.txt`.

- [ ] **Step 4: Write `add_greek.py`.** It refuses sources with another sha256. In this order:
  1. Fix Open Sans at wght 700, wdth 100.
  2. For each wanted character that Montserrat lacks: a lookalike points to the existing glyph (Γ, Π and Φ to Cyrillic Г, П and Ф; Ϊ and Ϋ to Ï and Ÿ). Any other is drawn from Open Sans, through a `T2CharStringPen` with Open Sans' glyph set so that accented letters are taken apart, scaled by 1000 / its units per em. Name these `greek.XXXX`.
  3. Kerning: add the new α δ ε σ ς φ ω to the class that `o` has as second letter, in each class-based pair table where `o` has one. Accented letters stay without, as their accents could touch the capital. No existing glyph changes class.
  4. Set the Greek bit (7) in OS/2's Unicode ranges. Add Open Sans' copyright line to name 0, and "; Greek added for Clipscript" to name 5.
  5. Before writing, compare with the original and stop on any difference: every old character maps to the same glyph, every old glyph has the same outline and width, and the samples below give the same Pillow mask (stroke 0 and 5) and length at 27, 54, 81 and 130 pixels: `GOAL! AVATAR office To "11" 1.5`, `Très Ещё гол ÄÖ ľ' ГА`, `Ω λ μ π Δ Λ χ`, `fi fl waffle 90+3`.

  `README.md` beside it gives the sources, hashes, `pip install fonttools==4.69.1`, the command, and that Studio's lists must be made again afterwards (Task 2, step 3).

- [ ] **Step 5: Build** with a virtual environment in the scratchpad, over `assets/fonts/Montserrat-Bold.otf`. Build twice: both files must be identical (keep the original's modified time in `head`).

- [ ] **Step 6: Run** `./test.sh tests.test_fonts -v`. Expected: all pass. Then draw `ΓΚΟΛ ΣΤΟ 90! Τι απόκρουση, Γιάννη`, `ΓΑ ΤΑ ΑΥ ΛΥ` and `Ξεφύγαμε ΐ Ώ ς ζβθψω` in the scratchpad and look at the spacing. ΛΥ keeps Montserrat's spacing, whatever it looks like, as both glyphs are old.

- [ ] **Step 7: Run** `./test.sh`. Expected: all pass. **Commit**: `Greek in the caption font`.

### Task 2: Studio

**Files:**
- Modify: `web/src/script/characters.ts`, `web/src/render/widths.ts`, `web/vite.config.ts`, `web/src/ui/Dialogs.tsx`, `README.md`
- Test: `web/tests/unit/generate.test.ts`, `web/tests/reference/captions.ts`, `web/tests/reference/caption.test.ts`, `web/tests/browser/effects-review.spec.ts`, `web/tests/browser/page.spec.ts`

**Interfaces:**
- Consumes: the font from Task 1.
- Produces: `missingCharacter` and `widthOf` unchanged in signature, now knowing Greek.

- [ ] **Step 1: Change the tests.**
  - `generate.test.ts`: a clip with `Γκολ, Γιάννη!` has `(text "Γκολ, Γιάννη!"` in its script. A clip with `ᾶ` gives `the caption font has no character ᾶ`.
  - `captions.ts`: add `'ΓΚΟΛ by Γιάννης 2-1'` and `'Τι απόκρουση από τον τερματοφύλακα στο τελευταίο λεπτό'` to `WORDS`. This covers layout in Node and Chrome.
  - `caption.test.ts`: add `ΓΚΟΛ Τι απόκρουση Γιάννης ΤΑΥΤΑ Ώρα` to the words of both random tests, and `'Τι γκολ, Γιάννη! '` and `'ΓΑ '` to the texts of the longest captions.
  - `effects-review.spec.ts`: the test about missing characters types `Goal by ᾶris, 2-1` and expects `ᾶ` in the messages. The `Γκολ` it types later becomes `ᾶ`, as that part needs a refused text. Before it, `Goal by Yannis` becomes `Goal by Γιάννης`, which must now be in the script.
  - `page.spec.ts`: the built page serves `licence-opensans.txt`, containing `Open Sans Project Authors`. No test checks the other licences yet, so fetch it and `licence-montserrat.txt` in one new test, under the page's `/clipscript/` address.

- [ ] **Step 2: Run** in `web/`: `npm run test:unit`. Expected: the new Greek cases fail, and so does `the widths are those of the font`.

- [ ] **Step 3: Make both lists again**, in their present format and line lengths: `./run-python.sh web/tests/reference/characters.py` for `SHOWN`, and with `--widths` for `WIDTHS`. In the diff, only Greek may be new, and no old width may change.

- [ ] **Step 4: Credit Open Sans.** `vite.config.ts` publishes `licence-opensans.txt`. About says: "**Montserrat** is the font of texts, with Greek letters from **Open Sans**. SIL Open Font Licence 1.1. Licences: Montserrat · Open Sans", each linked. The README's licence section says the same with links to both files, and its "Emoji aren't supported" line becomes "Greek works, emoji don't."

- [ ] **Step 5: Run** in `web/`: `npm run check`. Expected: all pass.

- [ ] **Step 6: Run** in `web/`: `npx playwright test caption.spec.ts effects-review.spec.ts page.spec.ts --project studio`. Expected: all pass. **Commit**: `Greek captions in Studio`.

### Task 3: The whole thing, for real

**Files:** none, unless something is found.

- [ ] **Step 1: Make a real video.** With a recording generated by ffmpeg in the scratchpad, run `./make-video.sh` on a script with a Greek text and on one with an English text. Look at a frame of each with `./look.sh`. Make the English video from `eaf8e55` too: `ffmpeg -f framemd5` must give the same picture hashes.

- [ ] **Step 2: Run everything**, one after another: `./test.sh`, the same with ffmpeg 7 first in `PATH` (see the working notes), then in `web/` `npx playwright test --project studio` (about 8 minutes). Expected: all pass, except possibly "slow motion on the whole clip", which is known.

- [ ] **Step 3: Hand over.** Write a pull request text in the reply. List what the user must check: Greek in Studio on the branch, the spacing of their own Greek captions, and after merging, a Greek text on the published page. The user pushes and merges. Wait for their confirmation before planning the choice of five fonts.
