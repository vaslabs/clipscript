# Video Editing Skill Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Stop for the user's
> review after every task; do not start the next one without their go-ahead.

**Goal:** Claude edits videos through the `.clj` language, and extends it safely.

**Architecture:** Helper commands reuse `pipeline` and `advanced`. Steps carry their own descriptions, so `steps` and the skill never describe something the code doesn't have.

**Spec:** docs/superpowers/specs/2026-12-24-video-editing-skill-design.md

## Global Constraints
- Never open the user's recording; test on generated clips.
- Errors are one line, exit status 1, no traceback.

## Review Focus
- `look` near the very end of a video, on vertical video, and on very short ones. Task 1.
- An extension that fails to load must not break scripts that don't use it. Task 2.
- A merge request must not carry unrelated or private files. Task 3.

### Task 1: Helper commands
**Files:** `look.sh`, `check.sh`, `steps.sh`, `pipeline/look.py`, `advanced/make.py`, `advanced/evaluate.py`, `tests/test_helpers.py`

**Produces:** `@step(name, usage, about)`; `evaluate.describe_steps() -> str`; `look.look(video, span, output) -> list[float]`

- [x] Tests, implement, commit, stop for review

### Task 2: Extensions
- [ ] Loader, metadata and licence checks, personal folder, one real extension as the model; commit, stop for review

### Task 3: Skill and plugin
- [ ] Skill, plugin files, merge request steps, trials with fresh agents; commit, stop for review
