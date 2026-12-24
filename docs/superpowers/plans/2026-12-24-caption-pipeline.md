# Caption Pipeline Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Stop for the user's
> review after every task; do not start the next one without their go-ahead.

**Goal:** Cut a recording into a staged video and add animated captions, driven by two text files.

**Architecture:** Thin shell scripts call a small Python package. Python parses and validates the text files, builds ffmpeg commands, and (from task 2) draws captions with Pillow and pipes them to ffmpeg as an overlay.

**Tech Stack:** bash, ffmpeg/ffprobe, Python 3 standard library, Pillow. Tests use `unittest`.

**Spec:** docs/superpowers/specs/2026-12-24-caption-pipeline-design.md

## Global Constraints
- Never open the user's recording; tests generate their own clips.
- Never commit video files.
- Errors are one line on stderr naming `file:line`, exit status 1, no traceback.

## Review Focus
- File names with spaces (the real recording has them): must work. Task 1.
- Recording with no sound: must still cut and caption. Tasks 1, 2.
- Failed run: must not replace an earlier good output. Tasks 1, 2.
- Quotes, `->` and emoji-free punctuation inside caption text: kept as typed. Task 2.
- Captions that overlap in time: both drawn. Task 2.

### Task 1: Cutting
**Files:** `stage.sh`, `pipeline/timeline.py`, `pipeline/media.py`, `pipeline/stage.py`, `tests/test_timeline.py`, `tests/test_stage.py`

**Produces:**
- `timeline.ScriptError(Exception)`
- `timeline.Range(start: float, end: float, line: int)`
- `timeline.parse_range(text: str) -> tuple[float, float]`
- `timeline.parse_cuts(path) -> list[Range]`
- `timeline.check_within(ranges, duration: float, path) -> None`
- `media.probe(path) -> MediaInfo(duration, width, height, fps, has_audio)`
- `media.encode(args: list[str], output) -> None` (writes beside the output, renames on success)

- [x] Write tests, see them fail, implement, see them pass, commit, stop for review

### Task 2: Captions with positions
**Files:** `caption.sh`, `pipeline/timeline.py`, `pipeline/render.py`, `pipeline/caption.py`, `tests/test_captions.py`

**Produces:**
- `timeline.Caption(start, end, line, text, animation, vertical, horizontal)`
- `timeline.parse_captions(path) -> list[Caption]`; defaults `pop`, `bottom`, `center`
- `render.layout(caption, width, height) -> Sprite(image, x, y)`; wraps to 90% of the width

All animation names parse, but text is drawn static until task 3.

- [x] Tests: all nine positions land in the right ninth of the frame; text shows only within its range; long text stays in frame; sound is kept
- [x] Implement, pass, commit, stop for review

### Task 2b: Color and size (requested during review)
**Files:** `pipeline/timeline.py`, `pipeline/render.py`, `tests/test_captions.py`

**Produces:** `Caption.color` (`#rrggbb`), `Caption.size` (`small|default|big`), from `"text" -> [color: #hex size: big]`

- [x] Tests, implement, commit, stop for review

### Task 3: Animations
**Files:** `pipeline/animate.py`, `pipeline/caption.py`, `tests/test_animate.py`

**Produces:** `animate.state(name, elapsed, duration, characters) -> State(alpha, dx, dy, scale, reveal)`

- [x] Tests: every animation ends its entrance at alpha 1, offset 0, scale 1, reveal 1; each differs from `none` at the start; entrance and exit shrink to fit very short captions
- [x] Implement, pass, commit, stop for review

### Task 4: One command and README
**Files:** `make-video.sh`, `pipeline/make.py`, `tests/test_make.py`, `README.md` (holds the examples)

- [x] `./make-video.sh recording clip.txt [output]` (first version took cuts.txt and captions.txt); end-to-end test; commit, stop for review
