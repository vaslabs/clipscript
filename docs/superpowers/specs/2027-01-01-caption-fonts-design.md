# Caption fonts: Greek, a choice of five, and your own

Approved in conversation on 2027-01-01, with these five fonts and with Studio reading each
font file directly. Points marked *(call)* were filled in while writing.

## Why

Montserrat Bold, the only caption font, has no Greek alphabet, so Greek text is refused. While
fixing that, people also get a choice of looks, and can use a font of their own.

## Goals

- Modern Greek works in the default font and looks like it belongs with Montserrat.
- Five built-in fonts, all with modern Greek, all free to include.
- In Studio, people can upload a font. In scripts, they can name a font file.
- The command line and Studio draw the same.
- Existing captions, scripts and projects look exactly as before.

**Not included:** ancient Greek accents, emoji, text from right to left, a second weight or
italics, more than one font in a text, fonts from the web, fonts installed on the computer, a
shared library of uploads across projects.

**It fails if** any existing caption changes, or if a text that Studio accepts is refused, wraps
elsewhere or uses another font on the command line.

## The fonts

| In Studio | In a script | File |
|---|---|---|
| Montserrat | nothing, it is the default | Montserrat Bold, with Greek from Open Sans Bold |
| Narrow | `:narrow` | Fira Sans Extra Condensed Bold |
| Comic | `:comic` | Comic Relief Bold |
| Classic | `:classic` | Literata Bold |
| Retro | `:retro` | Press Start 2P |

- They come from the `google/fonts` repository, with the exact commit recorded. Each has its OFL
  text beside it in `assets/fonts`, a line in the README's licence section and one in Studio's
  About box. Studio publishes the licence texts as it does Montserrat's.
- `.gitignore` leaves out `*.txt`, so it needs an exception for these licences.
- Press Start 2P reserves its name, so its file must stay unmodified. Fira Sans and Comic Relief
  also stay unmodified. Literata comes as a variable font and is fixed at Bold, which its licence
  must allow. Check every licence in full, for reserved names too, before adding the file.
- Press Start 2P is much wider than the others. Retro is drawn at 0.7 of the usual text height
  *(call)*, the same in both tools. All others, uploads too, use the usual height.

### Montserrat with Greek

- One file, made by a script in the repository that needs `fonttools`. Only people who rebuild
  the font need that; `requirements.txt` doesn't change.
- Every existing character, its width, its spacing with others and its ligatures stay as they are.
- It covers every assigned character from U+0384 to U+03CE. Ones that Montserrat has, such as Ω, λ and π, stay.
  Only its Χ, a curly mathematical sign, makes way for the shape of X *(found while building)*.
- Letters that look like a Latin or Cyrillic one use Montserrat's own shape: Α Β Ε Ζ Η Ι Κ Μ Ν Ο
  Ρ Τ Υ, Γ (Г), Π (П), Φ (Ф), ο, Ϊ and Ϋ. The rest comes from Open Sans at wght 700, wdth 100,
  scaled only from its units to Montserrat's.
- The file's own information credits both projects. Open Sans' licence is added too.
- The new Greek letters have no kerning *(call)*. Look at ΓΑ, ΤΑ, ΑΥ and ΛΥ. Where a gap is
  obvious, reuse Montserrat's kerning for the matching letters.

A trial build on 2027-01-01 worked: about 10 KB larger, and 12 samples of old text in four sizes
came out pixel for pixel the same.

## In scripts

```clojure
(text "ΓΚΟΛ!" :comic)
(text "ΓΚΟΛ!" :big "#ffd400" "MyFont.ttf")
```

- The font is one more option of `text`, in any order. Giving two is an error, like two colors.
- Text in quotes that ends in `.ttf` or `.otf`, in any case, is a font file. Anything else in
  quotes is still a color. The file is looked up from the script's folder, like music.
- The font file counts as something the script reads, so the output can't overwrite it.
- `captions.txt` gets no fonts: the user will drop the `.txt` formats, in a task of its own.
- `steps.sh`, the README, and the video-editing skill list the fonts.
- The JSON form of scripts needs no change, as it already carries any option.

## In Studio

- **Font** is a setting of each text. It lists the five fonts, each written in its own look, then
  the fonts uploaded to this project, then *Upload a font…*.
- A new text uses Montserrat *(call)*, even if another text in the clip doesn't.
- An upload is kept like music and logos: in this browser, with its project. The same rules
  apply to files with the same name, files that go missing, replacing one, undo and read-only tabs.
- Dropping a font on the page sets it for the selected text. With no text selected, a message
  says to select one first *(call)*.
- A text whose font is missing is marked and never drawn in another font. Otherwise it is treated
  like a missing logo: the script is still written and the zip still made, which lists the file as
  missing, and saving the video asks for the file first *(call)*.
- The first time a font is uploaded to a project, Studio says: "The zip will include this font.
  Check that its licence lets you share it."
- The zip holds uploaded fonts beside the scripts. Importing it restores them.
- Built-in fonts are loaded only once a text uses them or the list is opened. If one can't be
  loaded, it can be tried again, as with Montserrat today.

## Which font files work

Both tools give the same answer, with the same reasons, for the kinds of file below. Chrome may
also refuse a slightly broken font that the command line can use *(call)*. Studio then says it
can't use the file. It never accepts a font that the command line refuses.

- TrueType or OpenType with outlines, in `.ttf` or `.otf`, up to 20 MB *(call)*.
- **Variable fonts are refused** *(call)*: "This is a variable font. Use a file with one weight,
  such as MyFont-Bold.ttf." The browser and Pillow pick weights and optical sizes differently, so
  they would not draw the same.
- Also refused: web fonts (`.woff`), collections, fonts with only colored or bitmap letters, and
  damaged files.
- Nothing else in a font is checked. If its weight is thin, captions are thin.

## Characters and fitting

- For every font but the default, "has this character" means that the font's own character table
  has it. Both tools read that table; Python needs a small reader, as Pillow doesn't offer it.
  The default keeps today's check, so that no old caption changes its verdict.
- Messages name other fonts: "the font Comic has no character 🎉", or "the font MyFont.ttf has no
  character Γ". For the default, the message stays as it is today.
- The default keeps its ready-made lists of characters and widths in Studio, made again with
  Greek, so typing needs no font to be loaded.
- For the others, Studio measures the text with the font itself, as it does when drawing. Widths
  of single letters aren't enough, as an uploaded font can have any kerning. The result is kept,
  so that typing stays quick.
- Until a font is loaded, its texts count as not checked yet. The script, zip and saved video
  wait for it, and don't claim a problem. If it turns out to be missing or can't be loaded, the
  wait ends: the script and zip are made with a warning that this text wasn't checked.

## Saved projects

- A text may have a `font`: the name of a built-in font, or the id of an uploaded file. Without
  one it is the default, so old projects open unchanged.
- Uploads are a new kind of media, `font`.
- A project is saved as version 2 while a text has a built-in font, and as version 3 while a font was uploaded, because the version with the five fonts already reads 2 *(call)*.
  A Studio tab left open from before the update then asks to reload the page. With version 1 it
  would open the project, drop the fonts and save it without them. All others stay at version 1.
- Importing checks these like everything else in a project.

## Approaches

- **Greek: one combined font (chosen).** Old text stays the same and neither tool has to switch
  fonts within a line. We have to keep a build script.
- **Greek: a second font for missing letters.** No building, but both tools would have to switch
  at the same places and agree on widths.
- **Greek: another font for everything.** Simplest, but changes every existing caption.
- **Checking: read each font file (chosen).** Built-in fonts and uploads share one path.
- **Checking: ready-made lists for all five, another path for uploads.** No loading to check a
  built-in font, but two systems to keep in agreement.

## Order of work

Each step works by itself and ends with a pull request, green checks, and a short list of things
for the user to check before the next one starts. Merging publishes Studio.

1. **Greek** in the default font, in both tools.
2. **The choice of five**, in scripts and Studio.
3. **Font files**, in scripts and Studio.

## How we know it works

- Old captions: text in Latin and Cyrillic, with ligatures, kerning and accents, drawn with the
  old and the new font in several sizes, is identical pixel for pixel.
- The comparisons between Studio and Python (layout, characters, widths, random captions, saved
  frames) also run for every built-in font and for a font given as a file, with Greek text.
- Each kind of refused font file is refused by both tools.
- A project with an uploaded font survives a reload, and an export and import. The exported
  script makes the same video on the command line.
- GitHub runs neither the comparisons with Python nor every Chrome test, so green checks there
  don't cover them. They are run on this computer before each pull request.
- The full set of tests passes with both ffmpeg 7 and the installed version. The one known
  failure, "slow motion on the whole clip", may remain.

## Left to the builder

- How the font files and the script that builds them are arranged.
- How to read a font's tables in Python and in Studio, and where the results are kept.
- The exact look of the font list, in the style of Studio's other settings.
