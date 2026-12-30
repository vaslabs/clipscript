# Clipscript Studio: a private video editor in the browser

> **For the agent building this:** you need no earlier conversation. Read this file fully, then `README.md` and `docs/superpowers/specs/2026-12-24-clj-language-design.md`. Work through the tasks in order, test first, ticking the boxes. Stop at every **STOP** until the user confirms the listed checks.

**Goal:** open a recording from your disk, mark cuts with shortcuts, add effects, text and music, preview, and save the finished video. No server ever sees a file. Work survives closing the browser, and exports as a zip with a small JSON file and `.clj` scripts that the existing command-line tool can run.

**Where:** a new `web/` folder in `/home/vnicolaou/vaslabs-ltd/instagrammer` (GitHub `vaslabs/clipscript`, public, MIT, copyright Vasilis Nicolaou).

## 1. Decisions for the user (defaults apply once this plan is approved)

1. **Licences.** Mediabunny (reads and writes video files) is MPL-2.0, and its AAC encoder contains LGPL ffmpeg code. Both are outside the project's agreed list (MIT, BSD, Apache 2.0, ISC, CC0, Unlicense, public domain, OFL for fonts). *Default: allow both, unmodified, with their licences and source links shown in the app.* Without the AAC encoder, Chrome on Linux could only save Opus sound, which some apps may reject.
2. **Hosting.** *Default: GitHub Pages at `https://vaslabs.github.io/clipscript/`.* It only serves the app's own files. The user must enable it (Settings → Pages → Source: GitHub Actions).
3. **Zip contents.** *Default: music and logos are included, the recording is not* (the real one is 520 MB). A checkbox includes it.
4. **Browsers.** *Default: desktop Chrome and Edge fully supported.* Firefox and Safari get a clear message for anything missing. No phone layout.
5. **`denoise` and personal extensions** are written to the script but not heard or seen in the browser in version 1. The app says so wherever it matters.

"Encrypted like Excalidraw" needs no encryption here: Excalidraw encrypts because it uploads shared drawings. We never upload. Links for sharing are out of scope.

## 2. Rules for the whole job

- **This is critical work** under the user's rules: Clipscript is public and this gets deployed. Test in the real target (the deployed page in Chrome) from the first milestone, don't continue while CI is red, and end each milestone with a short list the user checks. "Looks good" without the checks isn't enough: ask which ones were done.
- **Commit locally on the `studio` branch, never push or merge.** The user does both. Ignore the `gitlab` remote.
- **Never open the user's recording** (`2026-12-24 12-31-34.mkv`) or commit media. Tests generate their own clips with ffmpeg.
- **Respect the sandbox.** If something is blocked, tell the user what you need. Don't work around it.
- **Python stays the reference.** Don't change `advanced/`, `pipeline/` or `extensions/` to suit the browser. Report any bug you find there.
- **Leave the user's uncommitted `.gitignore` change alone.** It ignores `*.txt` and `*.clj` everywhere, so test scripts would silently go missing. Add `web/.gitignore` with `node_modules/`, `dist/`, `test-results/`, `playwright-report/`, `!*.clj` and `!*.txt`.
- Commit messages end with the attribution line your own session specifies.
- Interface text is plain English, short, and says what to do next. British spelling "licence", as in the README.

## 3. Facts already checked (29 December 2026, on the user's machine)

- Node 22, npm, Chrome 159, Firefox 162, Python 3.14 and ffmpeg 8.1 are installed.
- The recording is MKV: H.264 High, yuv420p, 60 fps, stereo AAC, 46 min 36 s, 545 MB.
- Headless Chrome reports: MKV with H.264 and AAC in `<video>`: "probably"; H.264 decoding and AAC decoding: yes; H.264 encoding at 1080×1920 60 fps: yes; Opus encoding: yes; **AAC encoding: no**. These are claims by the browser, so Task 2 proves them.
- `mediabunny` and `@mediabunny/aac-encoder` are both at 1.66.8. Exports include `Input`, `BlobSource`, `ALL_FORMATS`, `CanvasSink`, `VideoSampleSink`, `AudioBufferSink`, `Output`, `Mp4OutputFormat`, `StreamTarget`, `BufferTarget`, `CanvasSource`, `AudioBufferSource`, `canEncodeAudio`. Read the installed `.d.ts` files for exact signatures.
- **Playwright's own Chromium normally lacks H.264 and AAC.** Use `channel: 'chrome'`.
- MDN says Firefox can't encode AAC either. Chrome can keep file handles in IndexedDB and ask permission again; Firefox has no such file picker.
- Loading ffmpeg itself in the browser was rejected: far slower than native, about a 2 GB file limit, and a large download.

## 4. Architecture

Everything runs in the page. One **project** object is the truth. From it come the `.clj` script (pure text generation) and a **render plan** (which source frame, transforms and captions belong to output frame N). Preview and export use the same render plan and drawing code, so they can't disagree.

- **Tools:** TypeScript (strict), Vite, Preact with `@preact/signals` (MIT), `idb` (ISC), `fflate` (MIT), Mediabunny, Vitest, Playwright. Pin exact versions, commit the lockfile. Ask before adding any other runtime dependency.
- **Recording view:** a native `<video>` on a blob URL, for quick seeking with sound.
- **Clip preview:** a canvas at up to 960 px on the long side, following the audio clock and dropping frames when late.
- **Export:** a worker draws every frame at full size and encodes H.264. Sound is mixed first with `OfflineAudioContext` on the main thread, then passed to the worker.
- **No network:** a CSP meta tag in the built page: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; worker-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'`. No analytics, remote fonts or CDNs.

### Files in `web/`

- `src/model/project.ts`: types, defaults, validation. `src/model/edit.ts`: pure edits. `src/model/history.ts`: undo.
- `src/model/time.ts`: times and frames. `src/model/steps.ts`: the effects list.
- `src/script/generate.ts`: project to `.clj`.
- `src/render/plan.ts`, `caption.ts`, `animate.ts`, `effects.ts`, `draw.ts`, `sound.ts`.
- `src/media/source.ts`: reading files. `src/media/export.ts`, `export.worker.ts`: writing MP4.
- `src/store/db.ts`: saving. `src/store/zip.ts`: import and export.
- `src/ui/`: `App`, `Recording`, `CutList`, `Effects`, `ClipPreview`, `ScriptPanel`, `ExportDialog`, `Shortcuts`, `Projects`.
- `tests/unit/`, `tests/browser/`, `tests/reference/` (comparison with Python), `tests/media.ts` (generates clips).

## 5. The project format (`project.json`, version 1)

```ts
type Id = string                       // crypto.randomUUID()
type Project = {
  format: "clipscript-project"; version: 1
  id: Id; name: string; createdAt: string; updatedAt: string   // ISO 8601
  media: Media[]
  clips: Clip[]                        // several edits of the same footage; one .clj each
}
type Media = {
  id: Id; kind: "recording" | "music" | "image"
  name: string; size: number; lastModified: number
  duration?: number; width?: number; height?: number
  fps?: [number, number]; hasAudio?: boolean
}
type Clip = { id: Id; name: string; parts: Part[]; finish: Effect[] }
type Part = { id: Id; mediaId: Id; start: number; end: number; effects: Effect[] }
type Position = "center" | "top" | "bottom" | "left" | "right"
  | "top-left" | "top-right" | "bottom-left" | "bottom-right"
type Range = { start: number; end: number }
type Effect = { id: Id } & (
  | { type: "slow"; factor: number }                                   // 0.1 to 0.99
  | { type: "zoom"; amount: number; position: Position }               // 1 to 10
  | { type: "vertical"; fit: "blur" | Position }
  | { type: "text"; words: string; range?: Range; position: Position
      animation: Animation; size: "small" | "default" | "big"; color: string }
  | { type: "music"; mediaId: Id; volume: number }                     // 0 to 1
  | { type: "mute" }
  | { type: "denoise"; mode: "gentle" | "strong" | "voice" }
  | { type: "fade-out"; length: number }
  | { type: "black-and-white" }
  | { type: "logo"; mediaId: Id; size: number; position: Position }    // 0.01 to 1
  | { type: "shake"; range: Range; strength: number }                  // 0.005 to 0.1
  | { type: "vhs"; strength: number }                                  // 0 to 1
  | { type: "volume"; amount: number })                                // 0 to 10
type Animation = "pop" | "fade-in" | "slide-up" | "slide-down" | "slide-left"
  | "slide-right" | "bounce" | "typewriter" | "none"
```

Defaults for a new effect: slow 0.5; zoom 2 center; vertical center; text pop, bottom, default size, `#ffffff`; music 0.5; denoise gentle; fade-out 1; logo 0.15 top-right; shake 0.03; vhs 0.5; volume 2.

Rules: at most 100 parts per clip; `end > start`; ranges stay inside the part (or the finished clip); media names are unique in a project, because scripts find files by name; adding a different file with a taken name is refused with a message to rename it. Order in `effects` and `finish` is the order of steps, and it matters.

## 6. Language rules the generator must follow

- **Two clocks.** Inside a part, times are the recording's, even after `slow`. After `join`, times start at 00:00 and count as watched. **Always write `join`, even for one part** (checked: this is valid), so `finish` always uses the joined clock.
- **Time text** is `MM:SS` with up to 3 decimals (6 at the exact end of a cut) and no trailing zeros. Minutes may pass 59 (`65:03` is valid). Seconds below 10 are padded: `01:02.5`.
- **Round times down to the millisecond** (`Math.floor(seconds * 1000 + 1e-6) / 1000`). Python takes the first frame at or after a time, so rounding up could move a cut or caption by one frame.
- **The end of a cut is exact:** start (rounded down as above) + frames / fps, with up to 6 decimals, where the frames are those that start and end select. In milliseconds, lengths add up wrong and a dozen cuts lose or gain a frame. It is the number of frames that is exact: a typed start between two frames holds the first frame and drops the last, as the command line does. Effects that last to the end of a cut or clip end there too. The project and the interface keep milliseconds.
- **No ties:** if all cuts so far end within 0.02 frames of a half frame of the clip, that cut is made a little shorter. ffmpeg measures some frame rates a millionth off, which would otherwise decide. Slow motion has such ties inside it too, in .mkv files and in .mp4 files with a fine clock (90000): there the plan may show a frame up to two frames early or late, in at most 5% of frames as measured, but never a different number of frames.
- **Single frames:** a cut that gets only one frame at the clip's rate, with another cut after it, is refused. One alone often survives, but several lose frames, and one that is slowed may never end.
- **Strings:** escape `\` and `"` only. Real newlines aren't allowed, so turn them into spaces.
- **Numbers:** plain decimals, no exponents. Fade lengths have an `s`: `0.5s`.
- **Names:** recordings are `rec-1`, `rec-2` by first use. Don't derive names from file names.
- **Leave out defaults**, except: always write zoom's amount and music's volume.
- Validity is judged by the real `./check.sh`, not by your reading of it.

Expected output, to be used as the first golden test:

```clojure
; Goal, made with Clipscript Studio
(def rec-1 (video "match.mkv"))

(-> (join
      (-> rec-1
          (cut [31:09 31:14.9])
          (text "Skill issue" [31:13 31:14.5] :bounce :big "#ffd400"))
      (-> rec-1
          (cut [31:12 31:14])
          (slow 0.5)
          (zoom 2 :right)))
    (vertical :blur)
    (music "track.wav" 0.5)
    (fade-out 1s))
```

## 7. Rendering rules (port these; read the Python source for exact numbers)

- **Output shape and rate** come from the first part, as in `advanced/video.py: join`. Other parts are fitted with black bars. `vertical` makes it 1080×1920.
- **Frames per part** (`pipeline/join.py`): with lengths added up as watched, each part gets `max(1, round(total * fps) - framesSoFar)`. Python rounds halves to even; copy that.
- **Lengths are exact** (`exactCuts` in `model/time.ts`): the script, the plan and the joined clock all use it.
- **Slow:** output frame `n` of a part shows the source at `start + n / fps * factor`. Pitch is kept.
- **Captions:** port `pipeline/render.py` (`layout`, balanced wrapping, sizes, margins, outline) and `pipeline/animate.py` (`state`) line for line. Pillow's `stroke_width` is per side, so canvas `lineWidth` is twice that, with round joins. Use the repo's `assets/fonts/Montserrat-Bold.otf`. Wait for the font before measuring. On phone-shaped video the margins are 14% top and 20% bottom (`margins_y`).
- **Missing characters** (emoji, Greek) are refused with the same message as Python. Check against the font's real character table: canvas silently substitutes another font.
- **Effects:** copy the geometry in `advanced/graph.py` (`_zoom`, `_vertical`, `_fade_out`) and `extensions/`. Shake must match its formula. VHS only needs to look similar: grain is random.
- **Sound:** 48 kHz stereo. Mono goes to both sides in full. Music starts with the video, plays once, and is added under the existing sound. `mute` removes only the sound so far. A limiter holds peaks at 0.97.
- **Not in the browser:** `denoise` is skipped with a visible note.

## 8. Shortcuts

Ignored while typing in a field, except Ctrl+Z inside it, which stays the browser's own.

- `Space` play or pause; `J` `K` `L` back 5 s, pause, forward 5 s
- `←` `→` one frame; `Shift+←` `Shift+→` one second
- `I` start of a cut; `O` end of the cut, **which adds it to the list at once**
- `T` text at the current moment, 2 s long, cut short if the part ends
- `[` `]` set the selected cut's start or end to the current moment
- `↑` `↓` choose a cut; `Alt+↑` `Alt+↓` move it; `Delete` remove it
- `P` switch between recording and clip preview
- `Ctrl+Z`, `Ctrl+Shift+Z` undo, redo; `Ctrl+S` export the zip; `?` show this list

If `O` comes before `I`, or without `I`, nothing is added and a short message says why.

## 9. Tasks

For every task: write the failing tests, see them fail, implement, see them pass, run everything, commit.

### Milestone 1: proof in the real target

- [ ] **Task 1: an empty app, tested and deployed.** Scaffold `web/`. `npm run check` = types, lint, unit tests, build. Add `.github/workflows/web.yml`: runs on pushes and pull requests touching `web/`, `advanced/`, `pipeline/`, `extensions/` or `assets/`; on `ubuntu-latest` with Node 22, Python 3.14 and ffmpeg; runs `npm ci`, `npm run check` and browser tests with `channel: 'chrome'`. Deploy to Pages only from `main` after those pass, using GitHub's Pages actions with `pages: write` and `id-token: write` on that job alone. Vite `base` is `/clipscript/`. Leave `test.yml` unchanged.
  - Test: the built page loads with no console errors, and no request goes to another origin.
- [ ] **Task 2: prove the media path.** In `media/source.ts` and `media/export.ts`, with a generated 60 fps H.264/AAC MKV: play it in `<video>`; read frame 90 exactly; write a 3-second 1080×1920 MP4 with AAC sound.
  - Test: `ffprobe` reports h264, aac, 60 fps, 180 frames and 3.00 ± 0.03 s. Give every generated frame a readable number (for example, black and white blocks as binary digits) and check that the right ones come out.
  - Also build a 3 GB sparse or repeated file locally (not in CI) and confirm memory stays below 1 GB while seeking.
  - **If any of this fails, stop and tell the user** what failed and the options. The design depends on it.

**STOP 1.** User: enable Pages, push, confirm CI is green, open the deployed page in Chrome, choose the real recording, and confirm it plays with sound and seeks quickly near the end.

### Milestone 2: cuts, saving and the zip

- [ ] **Task 3: model, edits and undo.** `parseProject(value: unknown): Project` throws a readable error; edits return new projects; `History` keeps 200 steps and joins quick changes to the same field into one.
  - Tests: every limit in section 5; a newer `version` is refused with "made by a newer version"; unknown fields are dropped; undo after each edit returns an equal project.
- [ ] **Task 4: script generation.** `generateScript(project: Project, clipId: Id): string`.
  - Tests: the golden example in section 6; quotes, backslashes, newlines and `;` in captions, names and file names; frames at 30, 60 and 30000/1001 fps survive rounding.
  - Reference test: make matching media with ffmpeg, write 50 random valid projects from a fixed seed, and run `./check.sh` on each. All must pass, with the length equal to the app's own within 0.01 s.
- [ ] **Task 5: recording view, shortcuts and cut list.** Everything in section 8 except `T` and `P`. A timeline shows the cuts. A part can be renamed only through its times: no extra fields.
  - Browser tests: mark three cuts using only the keyboard; reorder, trim, delete, undo; typing `i` in a text field adds no cut.
  - If the browser can't play a file, show: `This browser can't play this file. Try: ffmpeg -i "in.mkv" -c copy out.mp4`.
- [ ] **Task 6: saving the session.** IndexedDB stores projects, music and image files, and Chrome's file handle for recordings. Save 500 ms after a change and when the page is hidden. Call `navigator.storage.persist()`. Show "Saved" or the real error.
  - On return, Chrome needs one click to allow the file again. Elsewhere, ask for the file and compare name and size; if they differ, warn and let the user decide.
  - Use Web Locks so a second tab on the same project is read-only and says so.
  - Tests: reload restores everything; a full disk (simulated) shows an error and keeps the work in memory; a second tab can't overwrite.
- [ ] **Task 7: zip export and import.** `exportZip(projectId, {includeRecording})` and `importZip(file)`. Flat layout: `project.json`, one `.clj` per clip (safe, unique names from clip names), `READ-ME.md` with the command to run, and media next to the scripts, since that is where scripts look.
  - Import always creates a new project with new ids, never replacing one. The JSON restores the project; the `.clj` files are for people and the command line and aren't read back. Say this in the export dialog.
  - Refuse: folders or `..` in names, a missing or invalid `project.json`, `project.json` over 5 MB, more than 500 files. Count real unpacked bytes, not the sizes the zip claims.
  - A zip with the recording must stream to disk in Chrome. Elsewhere, refuse above 1 GB with an explanation.
  - Tests: round trip is equal apart from ids; each refusal; unpack an export and run the real `./make-video.sh` on it.

**STOP 2.** User: with the real recording, mark five cuts by keyboard; close the browser and come back; export the zip, unpack it next to the recording and run `./make-video.sh`; confirm the cuts are where they were marked.

### Milestone 3: effects and preview

- [ ] **Task 8: effects list.** `steps.ts` holds each effect's name, plain description, fields, limits, whether it belongs to parts, the finish or both, and whether the browser can show it. The panel is built from this list. Effects can be added, reordered, changed and removed.
  - Warn, without blocking, when order is probably wrong: `vertical`, `shake` or `vhs` after `text`; `mute` or `denoise` after `music`; anything after `fade-out`.
  - Reference test: compare names with `./steps.sh`, so a step added in Python fails the test until it is listed here or marked as not supported.
- [ ] **Task 9: render plan.** `planClip(project, clipId): RenderPlan` with frame count, size, rate, and `frameAt(n)`. Pure, no browser APIs.
  - Tests: 20 one-second parts at 30 fps give exactly 600 frames; slow, mixed frame rates, caption times inside slowed parts, and the joined clock.
- [ ] **Task 10: captions and animations.** `layoutCaption` and `animationState`, as in section 7.
  - Reference test: a small Python script in `web/tests/reference/` calls the real `layout` and `state`, writing JSON for all positions, sizes and animations. Line breaks must be the same, boxes within 2% of the frame's shorter side, animation values within 0.001.
- [ ] **Task 11: drawing and sound.** The remaining effects, plus mixing. For pitch-preserving slow motion, use a small MIT, BSD, ISC or Apache library after checking its licence, or write a WSOLA stretch.
  - Tests: a 440 Hz tone at factor 0.5 stays within 5 Hz and doubles in length; music over silence; mute before and after music; peaks stay at or below 0.97.
- [ ] **Task 12: clip preview.** `P`, play, seek, and text dragged between the nine positions. Sound and picture stay within 50 ms. Show "Preview is skipping frames" rather than slowing down.

**STOP 3.** User: rebuild the "Skill issue" clip in the editor; check that slow motion, shake, text and music feel right, listening with headphones.

### Milestone 4: finished videos

- [ ] **Task 13: export to MP4.** Dialog with file name, length, progress, time left and Cancel. H.264 at 12 Mbps for 1080p60, scaled by pixels and frame rate, never below 4; AAC at 192 kbps. Stream to a chosen file in Chrome, otherwise download. Limit: 10 minutes; beyond that, offer the zip.
  - Closing the tab during export asks first. Cancel and failure leave no half-written file presented as finished.
  - Tell the user before starting if the clip uses `denoise`, and offer the zip instead.
  - Reference test: render five projects both here and with `./make-video.sh`. Same size, rate and frame count; sound length within 0.03 s; SSIM at least 0.95 (skip SSIM for `vhs`). Look at the frames yourself too.
- [ ] **Task 14: failures people will meet.** One test each: file moved or changed since last time; recording without sound; variable frame rate; rotated phone video; a 0-byte file; a HEVC file Chrome can't decode; permission refused; encoder failing halfway.
- [ ] **Task 15: offline, access and words.** A service worker caches only the app's own files and offers updates instead of forcing them mid-edit. Everything works by keyboard with visible focus and labels. Add an About page listing licences and source links, a README section with one screenshot, and a line on what is stored in the browser and how to delete it.
  - Tests: load once, go offline, complete an edit and export; no request to another origin during the whole flow.

**STOP 4.** User: make one real Reel on the deployed page, watch it on a phone with sound, and upload it privately to Instagram to confirm it is accepted. Try it once with the network off.

## 10. What is most likely to go wrong

- **Sound drifting from picture in long clips:** Task 13 checks length, so also check a marker (flash and beep) at the end of a 5-minute clip.
- **One-frame errors at cuts:** use the numbered frames from Task 2 everywhere.
- **Lost work:** never delete stored data on a failed read or a version change. Offer it as a download.
- **Memory:** close every `VideoFrame`, sample and bitmap. Test 200 seeks without growth.
- **Script and preview disagreeing:** add a reference test for each such bug before fixing it.

## 11. Not in version 1

Reading `.clj` back into the editor, sharing links, accounts, working together, phone layout, transitions, automatic subtitles, running Python extensions in the browser. Don't add these unasked.

## 12. Done means

All four STOP lists confirmed by the user, CI green on both workflows, all Python tests still passing, and a stranger can open the page, make a clip and leave with an MP4 and a zip that the command-line tool accepts.

## 13. Added by the user on approval: lean, fast, people first

The user approved this plan with its defaults and asked for a good, lean interface designed from human-computer interaction first, informed by modern video editors; a fast interface; good testing; and working imports and exports that fit the scripting language.

- **The design is `docs/superpowers/specs/2026-12-29-studio-ux-design.md`,** with a clickable mockup in `web/design/`. Interface tasks (5, 6, 7, 8, 12, 13, 15) follow it. Where it differs from this plan on looks or layout, the design wins; on data, scripts, limits, privacy and shortcuts, this plan wins.
- **Speed limits, measured in Chrome by browser tests on generated media:** the page is usable within 1 s from a local server; a key press shows its effect within 100 ms; with 100 parts, editing the list causes no main-thread task over 50 ms; first load is under 250 KB of compressed JavaScript, not counting the encoder, which loads only when exporting.

### Roles

- **Lead** (the main session): order of work, reviews, decisions, talking to the user.
- **UX designer:** the design and mockup, then a usability review of each built screen.
- **Media engineer:** Tasks 1, 2, 9, 11, 13.
- **Language engineer:** Tasks 3, 4, 7, 10.
- **Interface engineer:** Tasks 5, 6, 8, 12, 15.
- **Tester:** Task 14 and the speed limits; tries to break every milestone before its STOP.
- **Reviewer:** a fresh agent for every task, who didn't write the code.

Work happens on the `studio` branch in `.worktrees/studio`. Only one agent changes application code at a time. The user merges to `main`, which is what deploys.
