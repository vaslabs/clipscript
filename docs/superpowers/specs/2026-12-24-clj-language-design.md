# Advanced clip language (.clj) design

## Intent
`clip.txt` is quick for "these parts, with this text", and stays the default.
Its line format can't grow to cover things like a slow-motion replay, music or a
reusable caption style. The advanced option is a small language, inspired by
streams and functional programming, for clips that need them.

It borrows Clojure's look. It is not Clojure and needs no Java.

## Example

```clojure
(def rec (video "recording.mkv"))

(defn punchline [v words when]
  (text v words when :bottom :bounce :big "#ffd400"))

(-> (join
      (-> rec
          (cut [04:02 04:09.5])
          (punchline "Skill issue" [04:05 04:08]))
      (-> rec
          (cut [04:04 04:06])
          (slow 0.5)
          (zoom 2 :center)
          (text "Again." :top-left)))
    (text "@spherelimina" :top-right :small)
    (music "track.mp3")
    (fade-out 1s))
```

## Goals
- Same tool; the file extension picks the language.
- Every effect is a step with the same shape, so new ones add words, not grammar.
- Mistakes are reported in terms of the clip, with line and column, before
  encoding starts.

## Non-goals
- Loops, conditions, arithmetic, macros, `let`, or running real Clojure.
- Replacing or changing the `.txt` format, `stage.sh` or `caption.sh`.
- Picture-in-picture, transitions between joined parts.

## Running it

    ./make-video.sh recording.mkv clip.txt [final.mp4]     # simple, unchanged
    ./make-video.sh goal.clj [final.mp4]                   # advanced

- A `.clj` script names its own recordings, so none is given on the command line.
- File names inside a script are relative to the script's folder.
- Any other extension, or a recording given along with a `.clj`, is an error
  that shows the right usage.

## Language
**Values**

| Kind | Written as |
|---|---|
| Text | `"Skill issue"`, with `\"` and `\\` |
| Number | `2`, `0.5` |
| Time | `04:05`, `04:09.5`, `01:02:03` |
| Range | `[04:05 04:08]` |
| Length | `1s`, `0.5s` |
| Option | `:bottom` |
| Video | the result of a step |

`;` starts a comment. Commas count as spaces.

**Forms**
- `(def name value)` names a value.
- `(defn name [a b] body)` names a reusable step. The body is one expression.
- `(-> x (step a) other)` passes `x` as the first argument of `step`, and that
  result as the first argument of the next. A bare name is a step with no other
  arguments.
- Names must be defined before use, so recursion is impossible. Redefining a
  name, or a built-in, is an error.

- Functions and steps are not values: they can't be passed as arguments, named with
  `def` or returned. With no recursion either, the language is deliberately not
  Turing complete, and every script finishes evaluating.

A script is any number of definitions, then exactly one expression that gives a
video. That video is the output.

A function that is used as a step takes the video as its first argument, like the
built-in steps do (`v` in `punchline` above). There is no hidden argument.

## Steps
Every step takes a video first and returns a new video. Nothing changes in place,
so one video can be used many times.

| Step | Result |
|---|---|
| `(video "file")` | the whole recording |
| `(cut v range)` | only that range |
| `(join v1 v2 ...)` | the videos one after another |
| `(slow v factor)` | slow motion; `0.5` is half speed. From 0.1, below 1. Sound slows too, keeping its pitch |
| `(zoom v amount position?)` | enlarged `amount` times (1 to 10) towards a position, default `:center`; the frame size stays the same |
| `(text v "words" options...)` | a caption |
| `(vertical v fit?)` | 1080x1920. Crops to fill, towards a position (default `:center`), or `:blur` for the whole picture on a blurred background. Text on 9:16 videos keeps clear of the areas phone apps cover (added after first use) |
| `(denoise v mode?)` | less noise: `:gentle` (default), `:strong`, or `:voice`, a speech model that keeps only voices (added after first use) |
| `(mute v)` | no sound; music added afterwards is heard alone (added after first use) |
| `(music v "file" volume?)` | a track mixed under the existing sound, from the start of `v`; volume 0 to 1, default 0.5 |
| `(fade-out v length?)` | the end fades to black and silence, default `1s` |

**Text options**, in any order, at most one of each:
- When: a range. Left out, it is the whole of `v`.
- Position: `:bottom` (default) `:top` `:center` `:left` `:right` `:top-left`
  `:top-right` `:bottom-left` `:bottom-right`. `:left` and `:right` are halfway up.
- Animation: `:pop` (default) `:fade-in` `:bounce` `:typewriter` `:slide-up`
  `:slide-down` `:slide-left` `:slide-right` `:none`
- Size: `:small` `:big`
- Color: `"#ffd400"` or `"#fd0"`

These look exactly like their `.txt` counterparts.

## Clock
- A `video` has the recording's times. `cut`, `slow`, `zoom`, `text`, `music` and
  `fade-out` keep the clock they are given.
- After `slow`, 04:05 is still the same moment in the recording.
- `join` starts a new clock at 00:00.
- A range must lie inside the video it is used on; otherwise it is an error.
- Lengths (`1s`) and animation speeds are in seconds as watched at that step.

**Order matters.** Text added before `slow` or `zoom` is slowed or enlarged with
the picture; text added after is not. Music added before `fade-out` fades too.

## Joining different recordings
The first video sets frame size and rate. Others are scaled to fit, with black
bars if the shape differs. A part without sound is silent.

## Mistakes
Reported like the simple tool: one line, no traceback, exit status 1, earlier
output untouched. All are found before encoding.

    goal.clj:10:22: this caption ends at 04:12, but the video here is 04:02-04:09.5
    goal.clj:7:1: this ( is never closed
    goal.clj:4:5: unknown step map; the steps are cut, fade-out, join, ...

A mistake inside a `defn` names the place in the function and the call that led
there. The output may not replace any file the script reads.

## Small calls made while writing this
- Music plays once; if it is shorter than the video, the rest has no music.
- `slow` repeats frames at the same frame rate; it doesn't invent in-between ones.
- Names work inside a range, so `[start end]` is fine in a `defn`.
- A `defn` argument can't share a name with a step or an earlier definition.
- If no joined part has sound, the result has none.
- A result may use at most 100 parts of recordings, and evaluating a script may take
  at most 10,000 steps, so doubling functions get a clear error instead of
  overwhelming ffmpeg.

## Constraints
- Separate module from the simple tool. Duplicated code is acceptable; share where
  it makes sense. The simple tool must not depend on the advanced one.
- Needs only ffmpeg, Python 3 and `requirements.txt`.
- One final encode; no lossy intermediate files.
- Never open the user's recording in development; test on generated clips.

## Approaches
1. **Clojure look, our own Python reader (chosen).** No new dependencies, times
   as written, our own error messages. Not real Clojure, so its other functions
   don't exist.
2. Real Clojure, or Babashka (no Java). A full language, but times need quotes,
   errors are harder to make friendly, and there is something new to install.
3. Pipe syntax (`video | cut(...)`, or Elixir's `|>`). Closest to the original
   idea, but more grammar to define and maintain.

## Left to the builder
- Module names and how a script is represented between reading and encoding.
- How several caption layers reach ffmpeg. Text can now sit at different points in
  the chain, so the simple tool's single stream on standard input isn't enough.
  Feeding several live streams from one thread can deadlock.
- Reusing one recording in several places: opening it once per use avoids ffmpeg
  buffering everything between the uses.

## Milestones (commit, then stop for review)
1. Extension picks the language; reader, `def`, `defn`, `->`, `video`, `cut`, `join`
2. `text`
3. `slow`, `zoom`
4. `music`, `fade-out`, README section with examples
