# A Choice of Five Fonts: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. The user approved building this without another review of the plan.

**Goal:** Each text can use one of five built-in fonts, in `.clj` scripts and in Studio, drawn the same by both.

**Architecture:** Python keeps a table of fonts in `pipeline/fonts.py`. In Studio a font has a name (`model/fonts.ts`), a file that is loaded on demand, and a *ruler* (`render/rulers.ts`), which answers "has it this character" and "how wide is this word" without a canvas at hand. Montserrat's ruler is made from today's lists. The others' are made when their file is loaded, in the page and in the saving worker.

**Spec:** `docs/superpowers/specs/2027-01-01-caption-fonts-design.md`, step 2. `captions.txt` gets no fonts, as the `.txt` formats will be dropped.

## Global Constraints

- Names: `:narrow` Fira Sans Extra Condensed Bold, `:comic` Comic Relief Bold, `:classic` Literata at wght 700 and opsz 32, `:retro` Press Start 2P at 0.7 of the usual text height. No option means Montserrat.
- Fira Sans, Comic Relief and Press Start 2P stay unmodified. All four come from google/fonts at `8b0a1d0`.
- Other fonts than Montserrat: a character is there if the font's own table has it, once accents are put together (NFC). Invisible formatting characters are skipped. Message: `the font Comic has no character 🎉`.
- A project is stored as version 2 only while a text has a font.
- A font is loaded only when a text uses it or its list is opened. Until then its texts count as not checked.
- Scripts, projects and captions without a font don't change.

## Review Focus

- A font chosen for words it lacks, or that no longer fit: said at once, and the same as on the command line.
- A font that can't be loaded: no wrong font is ever drawn, and it can be tried again.
- Undo, a second tab, reload, and export and import keep the font.
- Changing the font quickly, or while a video is being made.
- Accents apart from their letters, in every font.

## Tasks

### Task 1: The command line
Files: `pipeline/fonts.py`, `pipeline/render.py`, `pipeline/timeline.py`, `advanced/video.py`, `advanced/evaluate.py`, `assets/fonts/*`, `assets/fonts/build/*`, `tests/test_fonts.py`, `tests/test_clj_text.py`.
Produces: `fonts.FONTS: dict[str, Font]` with `Font(name, label, file, scale)` and `Font.missing(text) -> str | None`; `Caption.font: str = "montserrat"`; `render._font(size, name="montserrat")`.

### Task 2: Studio's model and scripts
Files: `web/src/model/fonts.ts`, `model/project.ts`, `store/db.ts`, `store/zip.ts`, `render/rulers.ts`, `render/characterTable.ts`, `render/caption.ts`, `script/generate.ts`, and their tests.
Produces: `type Font`, `FONTS`, `FONT_NAMES`; `text.font?: Font`; `toStore(project)`; `rulerOf(font?)`, `setRuler(font, ruler)`; `readCharacters(bytes)`.

### Task 3: Drawing and saving
Files: `render/effects.ts`, `draw.ts`, `plan.ts`, `save.ts`, `save.worker.ts`, `ui/engine.ts`, and the comparisons with Python for every font.
Produces: `loadCaptionFont(bytes, font?)`, `familyOf(font?)`, `SaveRequest.fonts`.

### Task 4: Choosing a font
Files: `ui/fonts.ts`, `ui/Fields.tsx`, `ui/Menu.tsx`, `ui/views.ts`, `ui/saving.ts`, `ui/Dialogs.tsx`, `model/steps.ts`, `style.css`, browser tests.

### Task 5: Words, and the whole thing
README, skill, About box and licences, all tests on both ffmpeg versions, one fresh review, a real video with each font.
