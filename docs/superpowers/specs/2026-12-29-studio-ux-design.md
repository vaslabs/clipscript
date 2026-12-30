# Clipscript Studio: interface design

Mockup: `web/design/index.html`. Open it from disk. The dashed purple menu at the top switches states and isn't part of the design. The mockup shows layout, wording and behaviour; its code is throwaway.

The plan wins on data, scripts, limits, privacy and shortcuts. This document wins on looks and layout. Section 14 lists the gaps and conflicts between them.

## 1. The person and the job

They know the moment they want ("the goal at 31:09"), not editing words. Three things must be easy:

1. Get to an exact moment in a long recording.
2. See what will be saved.
3. Change their mind.

So the screen follows one sentence: **choose a cut on the left, see it in the middle, change it on the right, find moments at the bottom.**

## 2. What we take from other editors, and what we leave out

"Checked" means a page or a search summary on 29 December 2026 said so (section 15 says which). The rest is from general knowledge.

| Editor | We take | We leave out, and why |
|---|---|---|
| DaVinci Resolve, cut page | Two timelines at once: the whole recording and a close-up (checked). | Unlabelled blocks: a reviewer often picked the wrong clip in the overview (checked). Our close-up numbers the cuts, and the list shows times and pictures. |
| Final Cut Pro | `I` and `O` mark a range; clips close up with no gaps (both checked). | Skimming under the pointer: seeking a 46-minute file on every mouse move is slow, and moments shift by accident. |
| LosslessCut | A list of segments beside the video, made for long recordings. | Its many tools and export options: the person wants one short video. |
| Descript | A list you read from top to bottom is the edit. Deleting is reversible (checked). | Editing by transcript: gameplay has little speech, and subtitles are out of scope. |
| CapCut | One-click effects; settings beside the picture. | Its asset library and always-open multi-panel workspace (checked): most of it is unused in this job. |
| Clipchamp | Plain words for controls. | Split, then delete the leftovers (split checked): with 46 minutes of footage, almost everything is leftover. We mark what to keep. |

Also left out: tracks to stack things on, a separate source viewer, a media library, movable panels, keyframes, and icon-only toolbars. Each adds something to learn and nothing to this job.

## 3. Principles, and what each one decided

| Principle | Decision here |
|---|---|
| Recognition over recall | Buttons have words. `I`, `O`, `T`, `P`, `[` and `]` are printed on their buttons. |
| Few modes | Only one: *Recording* or *Finished clip*, a switch above the picture (the clip preview in this document). It changes only when the person changes it. |
| Visible state | A cut in progress is an amber stripe on the timeline and a sentence under the picture. |
| Undo, not confirmation | Removing a cut or effect happens at once and offers *Undo*. The only confirmation is deleting a whole project, which undo can't bring back. |
| Prevent errors | New effects go where they work best in the order, so warnings are rare. |
| No arithmetic | Both clocks are always visible (section 7). |
| Large targets | Main buttons are 32 px or taller. Nothing clickable is under 24 px, except very short cuts on the timeline, which can also be chosen in the list. |
| Progressive disclosure | Four common effects are visible and the rest are under *More*. Only one effect is open at a time. |
| Stable layout | Switching the view never moves a panel. Messages use a reserved line and don't cover the picture. |
| Answer at once | Every key changes something visible within 100 ms, even if it is only a message. |

## 4. The typical job: 30 actions

The mockup was driven through this in Chrome with real clicks and keys. An action is one click, one key press, or typing one value.

| Step | Actions | Count |
|---|---|---|
| Open the recording | *Open a recording*; choose the file | 2 |
| Go to the goal | click the time box; type `3109` and Enter | 2 |
| Cut it | `I`, `Space`, `O` when it ends | 3 |
| Mark it again for the replay | time box; `3112`; `I`; `Shift+→` twice; `O` | 6 |
| Slow and zoomed | *Slow*; *Zoom*; *right* | 3 |
| Second caption | `T`; type "Again." | 2 |
| First caption | `↑`; time box; `3113`; `T`; type "Skill issue" | 5 |
| Vertical | *Whole clip*; *Vertical* | 2 |
| Music | *Music*; choose the file | 2 |
| Save | *Save video*; *Save video* in the dialog | 2 |

What keeps it short:

- `O` adds the cut and selects it, so *Slow* applies straight away.
- The time box accepts `3109`, `31:09`, `31:09.5` and `1:02:03`.
- Text opens with the cursor in the words. Enter returns to the picture, so shortcuts work again.
- *Vertical* applies to every cut, and new cuts inherit it.
- Effects need no reordering.

## 5. Layout

| | 1280×720 | 1440×900 | 1920×1080 |
|---|---|---|---|
| Top bar | 48 | 48 | 48 |
| Cuts, left | 216 | 248 | 296 |
| Effects, right | 316 | 348 | 400 |
| Timeline, bottom, full width | 156 | 168 | 184 |
| Picture area (width × height) | 724 × 396 | 820 × 564 | 1200 × 728 |

The middle column, from top to bottom: view switch 40, picture, message line 28, controls 52. Widths change at 1360 and 1800 px.

When there is less room, give way in this order:

1. The side panels narrow to the 1280 sizes.
2. Effect summaries and cut descriptions shorten with "…".
3. The file details beside the view switch disappear.
4. Below 1100 px the page scrolls sideways. There is no phone layout.

Panels scroll inside themselves; the page never scrolls vertically. Opening an effect scrolls it fully into view. The *Script* tab widens the right column to 440 px (520 from 1360 px) and the picture shrinks to fit.

**Top bar:** project name and menu (rename, all projects, open a recording, import a zip, about and licences); saved status; undo; redo; *Shortcuts*; *Export zip*; *Save video*. *Save video* is the only filled button on the screen.

**Left:** clip name and menu, the cuts in playing order, then *Whole clip* fixed at the bottom. A cut shows its number, a picture, its times in the recording, how long it plays, and its effects.

**Right:** whatever is selected on the left. A cut shows its start and end, *Add to cut 2*, and its effects. *Whole clip* shows *Shape*, *Add to the whole clip*, and its effects.

## 6. Finding a moment in 46 minutes

At 1280 px the overview shows about 2.4 s per pixel: good for "about two thirds in", useless for a cut. So there are four levels, from coarse to exact:

1. **Overview:** the whole recording, always visible, with cuts marked and a box around the part shown below. Click or drag to move. Cuts are blue; the selected one is taller, not white, because white means the playhead.
2. **Close-up:** 30 s by default. `−` and `+`, or Ctrl+wheel, choose 5 s, 10 s, 30 s, 1, 5 or 15 min, keeping the playhead in place. At 30 s, a pixel is about 1.5 frames of 60 fps video. The wheel alone scrolls.
3. **Keys and buttons:** `J` `L` 5 s, `Shift+←` `Shift+→` 1 s, `←` `→` one frame.
4. **Typing a time** in the box under the picture. This pauses and centres the close-up.

Details:

- While playing, the close-up turns the page when the playhead reaches its edge. It doesn't scroll continuously.
- Cuts may overlap in the recording, as a replay does. They stack in up to three rows.
- Drag the ends of the selected cut to trim it. One drag is one undo step. The end moves by as much as the pointer moves, so a click alone changes nothing. Afterwards the message line says "Cut 3 now ends at 04:13.3. Undo".
- Blocks are drawn at their true width, at least 3 px. Under 40 px the selected cut has no handles, because they would cover it.
- Choosing a cut shows all of it: if either end is outside the close-up, use the shortest length that fits it with room around it.
- While dragging, seek only to the newest position and drop the older ones.

## 7. Two clocks

| | Recording time | Finished time |
|---|---|---|
| Means | where it is in the file | where it is in the saved video |
| Color | white | green, `--clip` |
| Used for | cuts, and text inside a cut | the whole clip, and text on it |

- Both are always under the picture. The one belonging to the current view is the box you can type in; the other is shown beside it.
- The finished clock is labelled "In the clip", because "Finished clip" reads like the clip's length. Outside every cut it says "not in a cut".
- If a moment is in several cuts, the selected cut counts; otherwise the first in playing order.
- `P` keeps the moment: 31:13 in cut 2 becomes 00:07.9 in the preview, and back. At a cut's end, as right after `O`, it opens at that cut's start. Outside every cut it shows the start of the chosen cut, and someone who only looked comes back to where they were.
- A slowed cut says "2 s of recording, plays for 4 s".
- Text in a cut shows both: `31:13 – 31:14.5`, and below it "In the clip 00:04 – 00:05.5".

## 8. Effects and their order

The list is titled "Effects, applied from top to bottom". Selecting one opens its settings, with arrows to move it. Rows can also be dragged.

A new effect is placed before the first one that should come after it:

`denoise, volume, mute, slow, crop, zoom, vertical, black-and-white, shake, vhs, logo, text, music, fade-out`

People can still reorder freely. When the order is probably wrong, the row says what will happen and offers *Fix the order*, which sorts that list as above and can be undone.

| Order | Message |
|---|---|
| vertical, shake or vhs after text | "Vertical also changes the text above it." |
| mute or denoise after music | "Mute also affects the music above it." |
| anything after fade-out | "Runs after the fade out, so the end won't be fully dark or silent." |
| crop after vertical, unless it is 9:16 too | "Crop comes after Vertical, so the picture is no longer 9:16." *Make it vertical again* adds Vertical after the crop. |
| crop after text, unless it keeps the whole picture | "Crop also cuts into the text above it." |
| whole-clip vertical, with text in cuts | "Vertical also shrinks or crops the text in your cuts." *Fix the order* moves it into every cut. |

Names on screen: Text, Slow, Zoom, Crop, Vertical, Mute, Volume, Reduce noise, Black and white, Shake, Old tape, Logo, Music, Fade out.

| | Visible | Under *More* |
|---|---|---|
| Cut | Text, Slow, Zoom, Crop, Mute | Volume, Reduce noise, Shake, Black and white, Old tape |
| Whole clip | Shape, Text, Music, Logo, Fade out | Crop, Mute, Volume, Reduce noise, Black and white, Old tape |

An imported project may hold others, such as a whole-clip zoom. Show and edit those normally.

### Vertical belongs to each cut

*Shape: Original or Vertical* is under *Whole clip*, but it writes a `vertical` step **into every cut, before its text**. New cuts copy it from the last cut. Each cut can then choose its own side to keep, which matters when a goal is on the right.

The reason: whole-clip steps run after `join`, so a whole-clip `vertical` runs after text inside cuts. I rendered both with `./make-video.sh` on generated video. With `(vertical :blur)` at the end, the caption came out at about half the size **and a blurred ghost of it appeared in the background**. With `vertical` in each cut, it was full size and clean.

Changing *Shape* or *Picture* for all cuts keeps the side of each cut. If a change takes a side away, the message says so, and the side comes back when the screen is filled again.

If cuts differ, *Shape* selects neither option and says "Set per cut".

### Choosing the part to keep

*Crop* starts with the whole picture framed. Dragging over a part frames it; dragging inside moves it, and eight handles resize it. The rest is dimmed. The frame is there while the crop's settings are open, and *Done* or Enter closes them.

- **Where:** on the recording, if that is the picture being cropped. After a zoom or in a vertical clip it isn't, so the frame is only in the finished clip, and *Show it* leads there.
- **Shape:** Free, Original, 9:16, 1:1, 4:5, 16:9. A shape stays while dragging, as near as even sizes allow. It isn't saved, only the part is.
- **Keyboard:** Tab reaches the part and then its bottom right corner. Arrows move by 1%, with Shift by 10%. The numbers can be typed too.
- **Different shapes:** the first cut sets the shape of the clip, and others get black bars. The panel says so, and offers *Crop all cuts the same* if that solves it. A new cut gets the crop that all others have.
- **Then vertical:** a crop of the whole clip goes into the cuts, before Vertical, so that the same part stays. If the cuts can't take it, such as with different shapes, Vertical comes after the crop instead.

### Where new text goes

| Situation | Text goes to |
|---|---|
| *Whole clip* selected | the whole clip, in finished time. `T` adds 2 s at the playhead; the *Text* button adds text that lasts the whole clip |
| Playhead inside the selected cut, its exact end included | the selected cut |
| Playhead inside another cut | that cut, which becomes selected |
| Outside every cut | the start of the selected cut, and it says so |

The exact end matters: `O` leaves the playhead there. Without that rule, the mockup put the replay's caption into the wrong cut.

Text lasts 2 s **as watched**, so it takes 1 s of recording at half speed. If the playhead is at the cut's end, the text starts at the cut's start. *Whole cut* removes the times.

Trimming a cut shortens its text and shakes to fit. If too little is left of one, it moves inside the cut. Text on the whole clip keeps its time when cuts change, and the message says so: "“GOAL” still starts at 00:04 in the clip."

Words are always kept as typed. If the caption font lacks a character or they don't fit, the field, the row, the cut, the script and the export all say so, and the clip has no script until they are changed.

## 9. Screens and states

Names in *italics* are entries in the mockup's menu.

| State | What the person sees |
|---|---|
| *First visit* | *Open a recording*, *Import a project zip* as a link, a place to drop files, the privacy line. Earlier projects are listed below once there are any. |
| *Opening* | File name, progress, Cancel. Shown only after 300 ms, so quick files don't flash. |
| *Permission needed* | "Allow match.mkv again". One button, and "Your 2 cuts are safe." |
| *Recording missing* | What it was called, its size and length; *Find the recording* or *Export zip*. |
| *Different recording* | Old and new name and size side by side; the person decides. |
| *Can't play* | The ffmpeg command from the plan, with *Copy command*. |
| *No cuts yet* | The left panel teaches `I` and `O`. *Save video* is off. |
| *Marking a cut* | Amber stripe from the start to the playhead, "Cut starts at 31:12.000", and *End cut* becomes the filled button. *Start cut* reads *Move start*. Esc or *Cancel* stops. |
| *Cuts and effects* | The normal screen, with a cut selected. |
| *Editing text* | Words, when, position, size, color, animation. In the preview, text can be dragged; nine targets appear while dragging. |
| *Order warning* | The message sits on the effect that causes it. The mockup shows only the within-one-list case. |
| *Whole clip* | Shape, then music, logo, fade out. |
| *Clip preview* | The joined clip. The timeline shows finished time, with music where the overview was. *Start cut* and *End cut* are hidden. A click on another cut chooses it and goes to that moment. Dragging a text shows its outline where it will land; a click chooses it, so that `Delete` removes it, and a double click edits its words. |
| *Clip preview without a file or text* | "Missing here: badge.png, song.wav." or why a text can't be shown, with a link to it. Everything else is shown. |
| *Skipping frames* | "Preview is skipping frames. The finished video will be smooth." |
| *Noise not heard* | Said in three places: under the preview, in the effect, and before saving. |
| *Several clips* | Clip menu: switch, new, rename, remove. Each clip has its own cuts and script. |
| *Script* | Read-only, with the selected cut's lines highlighted, and *Copy*. |
| *Export zip* | What is included, a checkbox for the recording with its size, and what isn't read back. |
| *Import zip*, *Import refused* | What was found, and that it opens as a new project; or the exact reason it was refused. |
| *Save video*, *Too long to save* | Name, length, picture size, file size. If something blocks saving, one box takes their place: "Fix these first:" ("Fix this first:" for one), a line for each with its link, and *Export zip instead* where the zip can do it. Reduce noise is a plain note below it. The export dialog says when someone wants the video. Videos and zips are normal downloads. The browser's window for saving is never used, because it empties an existing file as soon as it is chosen. |
| *Saving*, *Saved video*, *Save failed* | Percent, frames, time left, Cancel; then done, or why not and what to do. |
| *Second tab* | Read-only with a banner. Playing, copying the script, exporting and saving still work. When the other tab closes, editing turns on. |
| *Not saved* | Red status and banner with the real cause and *Export zip*. It stays until a save works. |
| *Music or logo not saved* | Red status that names the file. The page asks before it closes, until the zip is exported. |
| *Music or logo missing* | Its row says so, with *Choose it again*; the export dialog says it won't be in the zip. |
| *Offline* | Only the status changes, because everything still works. |
| *Update ready* | Banner with *Reload*. Never reloads by itself. |

Adding a visible effect in the recording view changes nothing in that picture, so the message line offers "Zoom added. *See it in the finished clip*". Effects on the sound don't offer it. The view doesn't switch by itself, because someone marking several cuts would lose their place.

## 10. Shortcuts

Exactly the plan's list. Each has a mouse equivalent:

| Keys | Mouse |
|---|---|
| `Space`, `K` | play button |
| `←` `→` | frame buttons |
| `J` `L`, `Shift+←` `Shift+→` | click or drag on either timeline |
| `I` `O` `T` | buttons under the picture |
| `[` `]` | *Use now* beside Start and End, or drag the cut's ends |
| `↑` `↓` | click a cut in the list or timeline |
| `Alt+↑` `Alt+↓` | arrows on the selected cut, or drag |
| `Delete` | ✕ on the selected cut |
| `P` | view switch |
| `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+S`, `?` | top bar |

They are taught in place: on the buttons, in the empty cut list, in the amber message, and in tooltips. There is no tour.

Rules the plan leaves open:

- `Space` and `Enter` press a button that was reached with `Tab`. After a mouse click the button doesn't keep focus, so `Space` plays.
- Arrow keys belong to a focused slider, menu or choice group. Otherwise they step frames or choose cuts.
- `↓` past the last cut selects *Whole clip*.
- Choosing a cut moves the playhead to its start.
- The cuts and *Whole clip* are one tab stop, on the chosen one. `↑` and `↓` move the focus and the choice together; focus alone chooses nothing. `Delete` and `Alt+↑` act on the row with the ring around it.
- After a click in an effect, or Enter in its words, its row has the focus: `Delete` and `Alt+↑` act on that effect. Elsewhere in the right panel they do nothing and say so.
- If the row with the focus goes away, the next row gets it, or the first *Add* button.
- `Delete` removes a cut only while its row or its block has the focus, or right after choosing or marking it. After any work in the right panel, it removes nothing until a cut is chosen again.
- A slider gives the arrows back once the mouse lets go of it.
- `I` and `O` in the clip preview change nothing and offer to switch to the recording. `[`, `]` and *Use now* work there while the playhead is in the chosen cut.
- Every edit in the clip preview, undo included, keeps the cut and its recording time, not the clip time. If that moment is gone, the nearest one in the cut; if the cut is gone, the start of what took its place.
- A warning goes with the next thing that works, such as play, step, jump or an edit. An *Undo* in a message is only there while it undoes what the message says.
- In the clip preview, opening or changing an effect while paused goes to where it can be seen, unless it can be already. The open text is shown at rest.
- `Ctrl+S` opens the export dialog with *Export zip* focused, so Enter finishes.
- `Escape` closes a dialog or menu, leaves a field, or cancels a cut in progress. While a video is being saved it does nothing: only *Cancel* stops that.

## 11. Accessibility

- **Focus order:** top bar, cuts, view switch, controls, effects, timeline. It follows the page order; no positive `tabindex`.
- **Focus ring:** 2 px `--accent`, 2 px away from the control, never removed.
- **Timeline:** the overview is a slider with a spoken time. Blocks on the close-up aren't tab stops, because the cut list offers the same.
- **Dialogs:** focus moves in, stays in, and returns to the button that opened it.
- **Names:** "Cut 2, 31:12 to 31:14, plays for 4 s, slow, zoom". Icon buttons have names, such as "Move cut 2 earlier".
- **Spoken messages:** the message line is a polite live region. The clocks aren't, or they would talk constantly.
- **Not by color alone:** selected choices also have an outline and bold text; warnings have words.
- **No drag is required** (WCAG 2.5.7): the position grid replaces dragging text, arrows replace dragging cuts.
- **Reduced motion:** no interface transitions. Caption animations still play during playback, since they are the content, but a paused preview shows text at rest.
- **Zoom:** at 200% browser zoom the page scrolls sideways rather than hiding controls.

Contrast, calculated from the tokens. The aim is 4.5 for text and 3 for control edges.

| Pair | Ratio |
|---|---|
| text on `--bg-1` | 14.7 |
| secondary text on `--bg-1` / `--bg-2` / a selected cut | 8.3 / 7.3 / 6.0 |
| accent, green, amber or red text on its backgrounds | 7.3 or more |
| dark text on a selected timeline block | 8.5 |
| `--edge` on `--bg-0` / `--bg-1` / `--bg-2` | 4.7 / 4.4 / 3.8 |

`--line` is decoration only. Anything that marks a control uses `--edge`.

## 12. Design tokens

Greys have no tint, so they don't affect how colors in the video look. Bright color stays away from the picture.

| Token | Value | Use |
|---|---|---|
| `--bg-0` | `#121212` | around the picture, fields, timeline lanes |
| `--bg-1` | `#1b1b1b` | panels, bars, dialogs |
| `--bg-2` / `--bg-3` | `#262626` / `#333333` | buttons and rows / hover |
| `--line` / `--edge` | `#3a3a3a` / `#808080` | dividers / control borders |
| `--text` / `--text-2` | `#ededed` / `#b4b4b4` | main / secondary text |
| `--accent` / `--accent-bg` | `#7ab8ff` / `#20364d` | cuts, selection, focus, links |
| `--clip` | `#7ddba3` | finished time, music |
| `--mark` / `--mark-bg` | `#f2b84b` / `#40310f` | cut in progress, warnings |
| `--bad` / `--bad-bg` | `#ff8b80` / `#4a201c` | errors |

- **Type:** `Inter, "Adwaita Sans", "Segoe UI", Roboto, "Noto Sans", system-ui, sans-serif`, using whatever is installed. Sizes 12, 13 (base), 15 and 20; dialog titles 18; screen titles 22; key labels and timeline text 11. Weights 400 and 600. Times use `tabular-nums`, so they don't jump.
- **Script:** `ui-monospace, "Cascadia Code", "SF Mono", Consolas, "Noto Sans Mono", monospace`, 12.
- **Captions in the picture:** the repo's Montserrat Bold, only on the canvas.
- **Spacing:** 4, 8, 12, 16, 24. **Radii:** 4 small, 6 controls, 10 dialogs.
- **Heights:** buttons and fields 32, effect chips 30, small icon buttons 28, first-visit button 44.
- **Motion:** background color only, 100 ms.

## 13. Interface text

Sentence case. Say what happened, then what to do. No exclamation marks and no codes. `match.mkv` and numbers are examples.

| When | Text |
|---|---|
| First visit | Cut a clip out of a long recording. / Your files stay on this computer. Nothing is uploaded. |
| No cuts | No cuts yet. Find a moment, then: I where it starts, O where it ends. Each cut lands here. They play from top to bottom. |
| Cut in progress | Cut starts at 31:12.000. Go to where it ends and press O. |
| Cut added / removed | Cut 2 added, 2 s. Undo / Cut 2 removed. Undo |
| Cut trimmed with a key | Cut 3 now ends here: 6.5 s became 7 min 55 s. Undo |
| Playhead before the start | Cut starts at 20:00.000. You are before it. Go past it, or press I to move the start here. |
| `O` without `I` | Press I where the cut starts, then O where it ends. |
| `O` before `I` | The end has to come after the start. Nothing was added. |
| `I` or `O` in the preview | Switch to the recording to mark cuts. |
| `[` or `]` outside the chosen cut, in the preview | Go to a moment in cut 1 first. |
| Preview didn't load | The finished clip can't be shown, because a part of the editor didn't load. *Try again* |
| Page older than the app | There is a newer version of the editor. Reload the page to see the finished clip. Your work is saved. |
| `P` without cuts | Mark a cut first. The finished clip is your cuts, joined. |
| `T` without cuts | Mark a cut first, then add text to it. |
| Bad time | Type a time like 31:09 or 31:09.5. |
| Time past the end | The recording is 46:36.2 long. |
| Trim moved text | Text was moved to stay inside the cut. Undo |
| 100 cuts | A clip can have up to 100 cuts. Start a new clip for more. |
| Same file name | This project already has a different file called track.wav. Rename the new one and add it again. |
| Missing character | The same message as the Python tool, under the words field. |
| Saved / not | Saved in this browser / Your last changes aren't saved: this browser's storage is full. Keep this tab open and export the zip. |
| Permission | Allow match.mkv again. The browser asks each time you come back. Your 2 cuts are safe. |
| Missing | Can't find match.mkv. It may have been moved or renamed. Your 2 cuts are safe. Choose the file to carry on. |
| Different file | Is this the same recording? If it's a different recording, your cuts will show the wrong moments. If this browser has a copy of the old one: If you use this one, keep the file. The copy in this browser will be removed. |
| The other file doesn't work, but the old one does | *Choose another file* and *Keep the old file*, which goes back to the editor |
| Export, a song or logo that can't be read | Can't be read: song.wav. The script may stop there. |
| Second tab | This project is open in another tab. You can look, but not change it here. Close the other tab to edit. |
| Preview is late | Preview is skipping frames. The finished video will be smooth. |
| Reduce noise, in the effect | Not heard in this browser, and not in videos saved here. It works when you run the script from the zip. |
| Reduce noise, before saving | The saved video won't have Reduce noise. To get it, export the zip and run its script with make-video.sh. |
| Save or export | One MP4 to watch and share. / To watch or share the clip, save the video instead. |
| Over 10 minutes | This clip is 12:40 long. Videos saved here can be up to 10 minutes. Shorten it, or export the zip and run its script. |
| Saving | 53% About 6 s left. Keep this tab open. Closing it stops the save. (Once a save is known to go on in a hidden tab: You can use other tabs. Closing this one stops the save.) |
| Saving, the tab's title | 53% – Saving, then Video is ready or No video until the person is back on the page |
| Video or zip is made | match-Clip-1.mp4 is in your browser's downloads. *Download again* |
| Too little room | There isn't enough room to make the zip. Free some disk space, and try again. / There may not be enough room: the video can take up to 900 MB, and this browser has 400 MB left. Free some disk space first. |
| HDR recording, next to its name | HDR: the finished clip's colors look stronger than here |
| The browser doesn't know the picture's format | To use it, convert it to H.264. / iPhones record HEVC by default, which many browsers can't play. For the next videos, choose Settings > Camera > Formats > Most Compatible on the iPhone. |
| Cancelled | Stopped. No video was saved. |
| Failed | The video wasn't saved. (the real cause) Your project is safe. |
| Export zip | Keeps the whole project in one file, to back up, send, or run on the command line. / Without it, whoever opens the zip needs their own copy of match.mkv. / Opening the zip here restores everything. Changes made to the scripts aren't read back. |
| Import | It opens as a new project. Nothing you have is replaced. |
| Import refused | holiday-photos.zip has no project.json, so it isn't a Clipscript Studio project. Nothing was changed. |
| Update | A new version is ready. Reload when it suits you; your work is saved. |

Say "cut" for a part, "clip" for the joined result, "recording" for the source, and "project" for all of it. Never "part", "segment", "sequence", "render" or "finish" on screen.

## 14. For the builders

### Shared state

Signals: `project`, `clipId`, `selection` (a part id or `"finish"`), `openEffect`, `view` (`"recording" | "clip"`), `recordingTime`, `clipTime`, `playing`, `markStart` (`number | null`), `window` (`{start, length}`), `saveState`, `readOnly`, `message` (`{text, kind, action?}`). Only `project` and the selection go into undo.

**For speed:** the playhead, clocks and canvas follow the time signals directly. Moving the playhead must not re-render the lists or panels. Load cut pictures after the list appears, one at a time, and keep them.

### Components

| File in `src/ui/` | Holds | Needs |
|---|---|---|
| `App` | grid, top bar, banner, message line, dialogs | `project.name`, `saveState`, `readOnly`, `message`, `canUndo`, `canRedo` |
| `Projects` | first visit, project menu, opening, permission, missing, different and can't-play screens, import dialog | project list, media status, `onOpen`, `onImport`, `onAllow` |
| `Recording` | video, view switch, controls, clocks, both timelines | `recordingTime`, `markStart`, `window`, parts, `selection`, `onMark`, `onTrim`, `onSelect` |
| `CutList` | clip menu, cuts, *Whole clip* row | clips, parts, `selection`, lengths, `onSelect`, `onMove`, `onRemove` |
| `Effects` | start and end, shape, chips, effect list, fields | selected part or finish, `openEffect`, `steps.ts`, `onEdit` |
| `ClipPreview` | canvas, nine drop targets, finished-time timeline | `RenderPlan`, `clipTime`, `playing`, skipping flag, `onPosition` |
| `ScriptPanel` | *Script* tab | `generateScript` output with line ranges per part, `selection` |
| `ExportDialog` | save video in all its states, export zip | clip length, size, rate, warnings, progress, `onStart`, `onCancel` |
| `Shortcuts` | the key handler and the list dialog, from one table | actions, `view`, focus |

`Recording` and `ClipPreview` share the controls and clocks. A small `Transport` and `Timeline` file would keep both short.

`steps.ts` also needs, for each effect: its place in the order, whether it is behind *More*, and a one-line summary. `edit.ts` needs `setShape(clip, fit | null)`, and `trimPart` that fits ranges to the cut.

### Decisions the plan left open

1. *Shape* writes `vertical` into every cut, before text.
2. New effects are placed by a fixed order instead of at the end.
3. New text lasts 2 s as watched, not 2 s of recording.
4. Trimming shortens or removes text that no longer fits.
5. The view never switches by itself.
6. Typing a time pauses. `O` doesn't pause.
7. *Save video* and *Export zip* are separate buttons, and "Saved in this browser" is a status, so the three are not confused.

### Conflicts and gaps in the plan

1. **Vertical and text (section 6 and Task 8).** The plan's golden example has text in a cut and `(vertical :blur)` for the whole clip, which gives the small caption and ghost described in section 8. Keep it as a generator test, since it is valid. Task 8's warning also has to look across cuts and the whole clip, not only within one list.
2. **Letter shortcuts can't be turned off.** WCAG 2.1.4, level A, asks for that, or for remapping. Suggested: one checkbox in the Shortcuts dialog. Needs the lead's decision; it isn't in the mockup.
3. **`Space` and arrows on focused controls.** The plan ignores shortcuts only while typing. Taken literally, `Space` could never press a focused button. Section 10 has the rule.
4. **"2 s long" for `T`** doesn't say which clock. See decision 3.

### Suggestions, not in the design

- *Replay*: copies the selected cut, slowed and zoomed. Saves about six actions in the typical job.
- `G` to jump into the time box.
- Sound waveform in the close-up, to find shouts and whistles. Reading 46 minutes of sound costs time, so measure first.

## 15. What was checked

- **Mockup:** rendered in headless Chrome at all three sizes in every state. An automatic check found no clipped text in bars, panels and dialogs, no overlapping bar items, and no control under 24 px apart from timeline blocks and the checkbox, whose label is clickable. No console errors, no outside requests. The typical job (jumping ahead instead of watching the goal), undo, trimming, dragging text, read-only and typing in fields were run with real input events.
- **Not checked:** a screen reader, other browsers, real video, or real people. STOP 2 and STOP 3 in the plan are the first tests with a person.
- **Read:** [Resolve cut page review](https://www.premiumbeat.com/blog/davinci-resolve-16-cut-page-review/) · [WCAG 2.1.4](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html) · [WCAG 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
- **Seen only in search summaries:** [Final Cut ranges](https://support.apple.com/guide/final-cut-pro/ver28cca92/mac) · [Descript, deleting text](https://help.descript.com/script-editing/delete-vs-ignore) · [Clipchamp shortcuts](https://support.microsoft.com/en-us/clipchamp/keyboard-shortcuts-for-clipchamp) · [CapCut desktop](https://www.capcut.com/resource/capcut-desktop-tutorial) · [WCAG target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). LosslessCut's documentation didn't answer my questions, so that row is from knowledge.
