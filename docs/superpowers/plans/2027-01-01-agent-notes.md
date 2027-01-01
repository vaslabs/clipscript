# Notes for an agent: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Notes mode in Studio: mark cuts, say in words what should happen in each, and copy one prompt from which an agent writes the script.

**Architecture:** A cut gets an optional `note`. A pure function turns a clip into the prompt, with times and steps from the script generator. Notes mode is a third value of the existing `tab` signal, so everything that opens an effect already leads back to Edit.

**Tech Stack:** Preact with signals, TypeScript, Vitest, Playwright in Chrome. No new dependencies.

**Spec:** `docs/superpowers/specs/2027-01-01-agent-notes-design.md`

## Global Constraints

- Work on branch `agent-notes` in `.worktrees/notes`; commands run in `web/`, after `npm ci`. Commit there. The user pushes and merges; merging to `main` publishes Studio.
- The project format stays at version 1. Projects without notes open as before.
- Existing tests stay as they are and keep passing. One browser test fails already: "slow motion on the whole clip" (issue 11).
- Never open the user's recording. Tests make their own; commit no media.
- Text on the page is plain and short, like the rest of Studio.

## Review Focus

- A clip whose text doesn't fit has no script: it still gets a prompt, which names the problem (Task 2).
- A note with several lines, quotes or only spaces: the list of cuts stays readable, and blank counts as no note (Task 2).
- Typing `i`, `o`, `t` or Enter in a note: they are text, and mark or add nothing (Task 3).
- Choosing another cut right after typing: each cut keeps its own words (Task 3).
- Trimming or moving a cut, undo, and reloading: the note stays with its cut (Tasks 1 and 3).

---

### Task 1: Cuts can have a note

**Files:** Modify `src/model/project.ts` (`Part`, `readClip`), `src/model/edit.ts`. Test `tests/unit/project.test.ts`, `tests/unit/edit.test.ts`.

**Interfaces:**
- Produces: `Part` with `note?: string`; `setNote(project: Project, clipId: Id, partId: Id, note: string): Project` in `edit.ts`.

- [ ] **Step 1: Write the failing tests**, with `goal()` from `samples.ts`:

```ts
// edit.test.ts
test('a note stays with its cut', () => {
  const noted = setNote(goal(), 'goal', 'p1', 'zoom at\nthe sphere ')
  const note = (from: Project) => from.clips[0]!.parts.find((one) => one.id === 'p1')!.note
  expect(note(noted)).toBe('zoom at\nthe sphere ')
  expect(note(movePart(noted, 'goal', 'p1', 1))).toBe('zoom at\nthe sphere ')
  expect(note(retimePart(noted, 'goal', 'p1', { start: 1870 }))).toBe('zoom at\nthe sphere ')
  expect(setNote(noted, 'goal', 'p1', 'zoom at\nthe sphere ')).toBe(noted)
  expect(setNote(noted, 'goal', 'p1', '').clips[0]!.parts[0]).not.toHaveProperty('note')
  expect(() => setNote(noted, 'goal', 'gone', 'x')).toThrow('This cut is no longer there.')
})

// project.test.ts
test('notes are read back, and old projects have none', () => {
  const project = goal()
  expect(parseProject(project).clips[0]!.parts[0]).not.toHaveProperty('note')
  project.clips[0]!.parts[0]!.note = 'zoom at the sphere'
  expect(parseProject(project).clips[0]!.parts[0]!.note).toBe('zoom at the sphere')
  Object.assign(project.clips[0]!.parts[0]!, { note: 5 })
  expect(() => parseProject(project)).toThrow('This project is damaged: clip 1, cut 1: the note is missing.')
})
```

- [ ] **Step 2:** Run `npx vitest run tests/unit/edit.test.ts tests/unit/project.test.ts`. Expected: the two new tests fail.
- [ ] **Step 3:** Implement. `setNote` keeps the words as typed, removes the property for `''`, and gives the same project if nothing changed. `readClip` reads `note` with `Reader.text` if it is there.
- [ ] **Step 4:** Run the same command. Expected: PASS. Then `npm run types`.
- [ ] **Step 5:** Commit: `Let a cut have a note`.

### Task 2: The prompt

**Files:** Modify `src/script/generate.ts`. Create `src/script/prompt.ts`. Test `tests/unit/prompt.test.ts`.

**Interfaces:**
- Consumes: `Part.note`.
- Produces: in `generate.ts`, `scriptPieces(project: Project, clipId: Id): { cuts: { times: string; steps: string[] }[]; finish: string[] }`; in `prompt.ts`, `promptFor(project: Project, clipId: Id): string | null`, null without cuts.

`scriptPieces` uses the same clocks and `step` as `video()`; share that code rather than copy it. `times` is the range in the script's `cut`. It doesn't throw for an effect that the script refuses; that one becomes `a text that needs a change, "its words": the reason`, or `a crop that needs a change: the reason`. `generateScript` gives exactly what it gives today.

- [ ] **Step 1: Write the failing tests.** The first pins the whole prompt:

```ts
test('the whole prompt', () => {
  const project = setNote(goal(), 'goal', 'p2', 'slow motion with text "Shoots at goal"\nand a shake')
  expect(promptFor(project, 'goal')).toBe(`Write a Clipscript script (.clj) that makes a video from "match.mkv".

Use the Clipscript video-editing skill if you have it. Otherwise, get Clipscript from https://github.com/vaslabs/clipscript and read its skill first. The recording should be in the folder you work in. If it isn't there, ask me where it is.

Join these cuts in this order. Their times are the recording's, written as scripts write them. Look at the recording in each cut before you place a zoom or a text.

1. Scene of interest cut between [31:09 31:14.9]: no changes of its own
   Already set, keep: (text "Skill issue" [31:13 31:14.5] :bounce :big "#ffd400")
2. Scene of interest cut between [31:12 31:14]: slow motion with text "Shoots at goal"
   and a shake
   Already set, keep: (slow 0.5) (zoom 2 :right)

For the whole video, after joining, already set, keep: (vertical :blur) (music "track.wav" 0.5) (fade-out 1s)
Times in these steps count from the start of the joined video. Move them if your changes make it longer or shorter.
`)
})
```

  The others:
  - One cut with no effects and the note `'  '`: its line is `1. Scene of interest cut between [00:01 00:05]: no changes`, and the prompt has neither `Already set` nor `For the whole video`.
  - A clip without cuts gives `null`.
  - A cut with `text('t', '日本')`: `generateScript` throws, and the prompt contains `a text that needs a change, "日本": the caption font has no character`.
  - Two recordings, `match.mkv` and `second.mkv`: the first line ends `from "match.mkv" and "second.mkv".`, and each cut's times are followed by ` of "match.mkv"` or ` of "second.mkv"`.
  - For `goal()`, every `times` and every step from `scriptPieces` is in `generateScript`'s text.

- [ ] **Step 2:** Run `npx vitest run tests/unit/prompt.test.ts`. Expected: FAIL, no `prompt.ts`.
- [ ] **Step 3:** Implement both. Notes are trimmed, and their later lines are indented by three spaces. The two lines about times in the finish come only if the finish has steps.
- [ ] **Step 4:** Run `npx vitest run tests/unit`. Expected: all pass, `generate.test.ts` unchanged.
- [ ] **Step 5:** Commit: `Write a prompt from the cuts and their notes`.

### Task 3: Notes mode on the page

**Files:** Create `src/ui/Notes.tsx`. Modify `src/ui/panel.ts` (`tab`), `src/ui/App.tsx`, `src/ui/Details.tsx`, `src/ui/CutList.tsx`, `src/ui/EffectBar.tsx`, `src/ui/Shortcuts.tsx`, `src/ui/studio.ts`, `src/ui/style.css`, `README.md`, `.github/workflows/studio.yml`. Test `tests/browser/notes.spec.ts`.

**Interfaces:**
- Consumes: `setNote`, `promptFor`.
- Produces: `tab: Signal<'effects' | 'script' | 'notes'>`; in `studio.ts`, `newest: Signal<Id | null>`, the cut that `endCut` just added.

What people see:
- In the top bar of the editor, a `.seg` group labelled `What to work on` with the buttons `Edit` and `Notes`, using `aria-pressed`. `Edit` opens the effects.
- In Notes, the right side is as wide as for the script. It has the heading `Cut 2` with its times, a `textarea` labelled `What should happen in this cut?` with the placeholder `Zoom in where the blue sphere jumps`, and below it `Prompt for your agent`, a *Copy* button and the prompt. The prompt wraps and scrolls.
- Without a chosen cut, the field makes way for `Choose a cut on the left to write its note.` Without any cuts, there is only `Mark a cut first. Then say here what should happen in it.`
- Copying says `Prompt copied.`, or the same sentence as `ScriptPanel` if the browser refuses. Share that code.
- In Notes, the list of cuts shows each note where Edit shows effects, and the bar of an open effect is hidden.
- After `endCut` in Notes, the new cut's field has the focus. Changing modes clears `newest`, so that switching never moves the focus.
- Enter in a `textarea` makes a new line, Esc leaves it. Each note's typing joins into undo steps with the field name `${part.id}.note`.
- In a second, read-only tab the field is `readOnly`, and Copy works.

- [ ] **Step 1: Write the failing browser tests** with the helpers in `editor.ts` and `effecting.ts` and a generated 12 s recording:
  - *From cuts to a prompt:* choose Notes; `I`, move, `O`; the field is focused; type `zoom i o t`, Enter, `second line`; there is still one cut. Esc; `O` and `I` work as shortcuts again; add a second cut with the note `slow motion`. Both notes and both time ranges are in the prompt, in order. Copy, with clipboard permission granted: the clipboard equals the prompt shown, and the message is `Prompt copied.`
  - *Each cut keeps its own note:* type in cut 2, click cut 1 at once, type there; go back and forth and compare both. Move cut 1 down: the prompt's order changes. Reload: both notes are there. Undo after typing in a note and pressing Esc brings back the words from before.
  - *Both modes share the cuts:* add a zoom in Edit, switch to Notes: the prompt has `(zoom 2`. Press `T` in Notes: Edit opens, with the new text's words focused.
  - *Read-only:* in a second tab, the field can't be changed and Copy works.
- [ ] **Step 2:** Run `npx playwright test notes.spec.ts --project studio`. Expected: FAIL, no `Notes` button.
- [ ] **Step 3:** Implement the above. In the README, after the sentence about marking cuts in line 5, add: `Or switch to Notes, say in words what should happen in each cut, and copy a prompt for your agent to write the script.` Add `notes.spec.ts` to the list of browser tests in `studio.yml`.
- [ ] **Step 4:** Run the same command. Expected: PASS. Take a screenshot of Notes at 1280 and 1920 px wide and look at both.
- [ ] **Step 5:** Run `npm run check`, then `npx playwright test --project studio` (about 8 minutes). Expected: nothing fails but the known test.
- [ ] **Step 6:** Commit: `Add Notes, a mode for prompting an agent`.

### Task 4: Try the prompt for real

- [ ] **Step 1:** In the scratchpad, generate a recording, copy the prompt that Studio makes for two noted cuts, and write the script by following only that prompt. Run `check.sh` and `make-video.sh` on it. Expected: both succeed, and the cuts start at the noted times. If the prompt misled, fix its text and the pinned test, and commit.
- [ ] **Step 2:** Give the user a short list to check: the look of Notes, a prompt from their own recording given to their own agent, and, after merging, the published page.
