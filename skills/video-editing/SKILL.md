---
name: video-editing
description: "Use when someone wants a video made, edited or changed: cutting or joining clips, highlights, Reels, TikToks or Shorts, captions or text on video, slow motion, replays, zoom, vertical or cropped video, music, muting, noise removal, logos, fades, looks and effects. Also use before writing ffmpeg commands, moviepy code or any script that edits video."
allowed-tools:
  - Bash(bash "${CLAUDE_PLUGIN_ROOT}/look.sh" *)
  - Bash(bash "${CLAUDE_PLUGIN_ROOT}/steps.sh")
  - Bash(bash "${CLAUDE_PLUGIN_ROOT}/check.sh" *)
  - Bash(bash "${CLAUDE_PLUGIN_ROOT}/make-video.sh" *)
---

# Video editing

A video is described by a `.clj` script, a small language that looks like Clojure.
The team shares one set of steps for it. Every edit produces two files: the video,
and the script that makes it. A later change is an edit to the script.

The tool is in `${CLAUDE_PLUGIN_ROOT}`, called TOOL below. Run it from the user's
folder, with `bash`. It needs `ffmpeg` and Python 3.14, and sets up the rest itself.

| Command | For |
|---|---|
| `bash "TOOL/look.sh" match.mkv [04:00-04:15] [-o look.jpg]` | 16 stills with their times, in one picture; also size, length and sound |
| `bash "TOOL/look.sh" goal.mp4 00:07.5` | one still in full size, to check text and details |
| `bash "TOOL/steps.sh"` | every step and option there is today, and the folder for new ones |
| `bash "TOOL/check.sh" goal.clj` | finds mistakes, without making the video |
| `bash "TOOL/make-video.sh" goal.clj goal.mp4` | makes the video |

## From request to video

1. **Look** at the whole recording, then closer at the part that matters, until you
   have times to a fraction of a second. The stills are pictures sent to Claude: if
   the footage seems private (family, patients, customers), ask before looking.
   In a long recording the stills are minutes apart and miss short moments. Use what
   the user said about when it happens, narrow down by things that stay changed, such
   as a score, or ask for a rough time.
2. **Run `steps.sh`.** The list grows, so read it each time.
3. **Write the script** next to the recording, named after what it makes. File names
   in it are relative to it.
4. **`check.sh`**, then **`make-video.sh`**.
5. **Look at the result** with `look.sh`: is the action in the picture? Is the text
   readable, clear of the action and of other text? After a color effect, can people
   still tell the teams or objects apart? Fix the script and repeat. Then delete the
   stills.
6. **Hand over** the video and the script. Say which moments you picked, by time, and
   what you couldn't check: you see stills, and can't hear or watch it play.

**Changing a video you made before:** find its `.clj` next to it, edit only what was
asked, and continue from step 4.

Choose sensibly and say what you chose. Ask only when you can't find the moment, or
when the answer changes the whole video.

## Example

```clojure
; goal.clj: the goal, then a slow-motion replay, as a Reel
(def rec (video "match.mkv"))

; a style of your own, used like any step; the video is the first argument
(defn punchline [v words when]
  (text v words when :bottom :bounce :big "#ffd400"))

(-> (join
      (-> rec
          (cut [04:02 04:09.5])
          (vertical :right)
          (punchline "Skill issue" [04:05 04:08]))
      (-> rec
          (cut [04:04 04:06])
          (slow 0.5)
          (vertical :blur)
          (text "Again." :bottom)))
    (text "@spherelimina" :top-left :small :none)
    (music "track.mp3" 0.3)
    (fade-out 1s))
```

- **Times** are the recording's until `join`; after it they start from 00:00. After
  `slow`, a time still means the same moment of the recording. Most effects take one, so
  a cut needn't be split to change a part of it: `(mute [04:05 04:06])`.
- **Order matters.** `crop`, then `zoom` and `vertical`, before `text`, or the text is
  cropped or enlarged. `denoise` and `mute` before `music`. `fade-out` last.
- **For Reels, TikTok and Shorts** use `vertical`. Choose the side the action is on,
  part by part; use `:blur` when it moves across the picture. `zoom` followed by
  `(vertical :blur)` is in between. Text stays clear of the apps' own buttons.
- **`crop`, `zoom` or `vertical`?** `crop` keeps one part and gives the video its shape:
  one of three tables, or everything but a taskbar or black bars. `zoom` keeps the
  video's shape, and can be for a moment only. `vertical` is for the shape of a phone;
  `crop` first if the part you want isn't at a side or in the middle. Read the shares
  for `crop` off a full-size still, and look at the result: is anything cut off?
  When joining, crop every part to the same width and height, or some get black bars.
- **"Quiet music under it"** depends on the recording. If its own sound is faint, raise
  that with `volume` before `music`.
- Give people about a second to read every three words.

## When no step does what is asked

Take the first of these that works:

1. **Combine steps**, for example `slow` and `zoom` for a replay.
2. **Name the combination with `defn`** in the script, when it is used twice.
3. **Add a step as an extension**, when it needs a filter, library or model that no
   step uses. Read [references/extending.md](references/extending.md) and follow it.
   The new step works at once, and the user can offer it to everyone.

Code, models, fonts and music from elsewhere have licences, also when the user found
them. Read the licence before using any of it; `extending.md` says which are fine and
what to do about the others.

An extension takes minutes, and the next person has it. A separate ffmpeg command or
script is a tool that one person has once. If you are about to write one that makes
or changes a video, write the extension instead. (`ffprobe` and measuring are fine.)

If something can't be done well this way, say so and say what comes closest.
