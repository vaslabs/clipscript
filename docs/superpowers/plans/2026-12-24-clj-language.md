# Advanced Clip Language Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Stop for the user's
> review after every task; do not start the next one without their go-ahead.

**Goal:** `./make-video.sh goal.clj` turns a Clojure-looking script into one video.

**Architecture:** `reader` turns text into nodes with positions; `evaluate` turns nodes into immutable `Video` values; `video` holds those values and the step semantics; `graph` turns the final `Video` into one ffmpeg command. All checks happen before encoding.

**Tech Stack:** Python 3, ffmpeg, Pillow, `unittest`.

**Spec:** docs/superpowers/specs/2026-12-24-clj-language-design.md

## Global Constraints
- New code lives in `advanced/`. It may import from `pipeline/` (`media`, `render`, `animate`, `ScriptError`); `pipeline/` never imports from `advanced/`.
- Errors are one line, `file:line:column: message`, exit status 1, no traceback, earlier output untouched.
- One encode, no lossy intermediates. Never open the user's recording.

## Review Focus
- A missing `)` in the middle of a file: blame the form it belongs to, not the end of the file. Task 1.
- Script run from another folder: file names resolve from the script's folder. Task 1.
- Joining recordings of different size, rate or sound. Task 1.
- Cutting an already joined or slowed video on frame boundaries: no lost or extra frame. Tasks 1, 3.
- Several `text` steps at different points in the chain: no deadlock, none missing on the last frame. Task 2.

### Task 1: Extension dispatch, reader, `def`, `defn`, `->`, `video`, `cut`, `join`
**Files:** `make_video.py` (dispatch), `make-video.sh`, `advanced/{reader,video,evaluate,graph,make}.py`, `tests/test_dispatch.py`, `tests/test_reader.py`, `tests/test_evaluate.py`, `tests/test_clj_video.py`

**Produces:**
- `reader.read(text) -> list[Node]`; nodes `List Vector Symbol Keyword String Number Time Length`, each with `pos: (line, column)`
- `reader.LangError(message, pos)`, a `ScriptError`
- `video.Video(width, height, fps, has_audio, start, end, length, made_by)`; `made_by` is `Source`, `Trim` or `Join`
- `evaluate.evaluate(nodes, folder) -> Video`; steps registered with `@step(name, usage)`
- `graph.build(video) -> (inputs, filter_graph, picture_label, sound_label | None)`

- [x] Tests, implement, commit, stop for review

### Task 2: `text`
**Files:** `advanced/video.py`, `advanced/graph.py`, `advanced/{evaluate,layers,encode}.py`, `tests/test_clj_text.py`

- [x] All options in any order; duplicates and out-of-cut ranges rejected; several layers in one encode; matches the `.txt` look
- [x] Commit, stop for review

### Task 3: `slow`, `zoom`
- [x] Clock kept after `slow`; sound length matches picture; order with `text` matters; zoom towards all nine positions
- [x] Commit, stop for review

### Task 4: `music`, `fade-out`, README
- [x] Volume, short tracks, silent videos; fade length checks; the design's example runs end to end
- [x] Commit, stop for review
