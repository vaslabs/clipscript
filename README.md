# Clipscript

Turn a long recording into a short captioned clip by editing one text file.

Prefer clicking? [Clipscript Studio](https://vaslabs.github.io/clipscript/) is a video editor in your browser. Mark your cuts, add effects and save the video. Or switch to Notes, say in words what should happen in each cut, and copy a prompt for your agent to write the script. Your recording never leaves your computer. It needs Chrome.

Using Claude? [Install the plugin](#with-claude) and just ask for the video you want.

Need replays, slow motion or music? See [`.clj` scripts](#advanced-clj-scripts).

## Quick start

You need `ffmpeg` and Python 3.14 or newer. Everything else is set up in a local `.venv` the first time you run a script.

**1. Watch your recording** and note the good parts in `clip.txt`, with the text you want below each one:

```
[01:10-01:25]
  [01:12-01:15] -> "They said football doesn't make sense on bar tables"

[04:02-04:09.5]
  [04:05-04:08] -> bounce -> "Skill issue"
```

**2. Make the clip:**

```bash
./make-video.sh recording.mkv clip.txt
```

That's it: `final.mp4` has both parts joined, with the text on top.

All times are the ones you see while watching the recording. Reorder, trim or remove parts freely; the text stays on the right moment.

## With Claude

Install it once, in a terminal:

```bash
claude plugin marketplace add vaslabs/clipscript
claude plugin install clipscript@vaslabs
```

Then ask, in the folder with your recording:

> Make a Reel from match.mkv with the goal around 4:05, then the goal again in slow motion with "Again." on it. Put music.wav quietly under it.

- You get the video and the `.clj` script that made it, so changes are quick: "make the replay slower".
- To find moments, Claude looks at stills from your video. Those pictures are sent to Claude.
- If a step is missing, Claude adds it as an [extension](#extensions) that works right away. It then asks whether to propose it here, so everyone gets it.
- For updates, run `claude plugin marketplace update vaslabs`, then `claude plugin update clipscript@vaslabs`. Or turn on auto-update in `/plugin`, under Marketplaces.

## Captions

```
[time] -> animation position -> "text" -> [color: ... size: ...]
```

Only the time and the text are required:

```
[00:01-00:03] -> "Just text"
[00:01-00:03] -> bounce -> "Pick an animation"
[00:01-00:03] -> top left -> "Pick a position"
[00:01-00:03] -> slide-up center center -> "Pick both"
[00:01-00:03] -> "Make it loud" -> [color: #ffd400 size: big]
[00:01-00:03] -> typewriter top center -> "Everything at once" -> [color: #f80 size: small]
```

| | Options | Default |
|---|---|---|
| **Animation** | `pop` `fade-in` `bounce` `typewriter` `slide-up` `slide-down` `slide-left` `slide-right` `none` | `pop` |
| **Position** | `bottom` `top` `center`, then `center` `left` `right` | `bottom center` |
| **Color** | a hex code, or `default` | white |
| **Size** | `small` `default` `big` | `default` |

## Good to know

- Times are `MM:SS` or `HH:MM:SS`. Decimals work: `00:09.5`.
- Lines starting with `#` are ignored, so you can leave yourself notes.
- To choose the output name, add it at the end: `./make-video.sh recording.mkv clip.txt intro.mp4`
- A caption has to fit inside the part above it.
- Captions shown at the same time need different positions, or they overlap.
- Greek works, emoji don't.
- Phone videos work, upright ones too. If a recording is damaged, you'll get a warning with your video.
- If a line has a mistake, you'll be told which one:

  ```
  error: clip.txt:2: unknown animation wobble; choose from fade-in, slide-up, ...
  ```

## Advanced: `.clj` scripts

For replays, slow motion, zoom, music and reusable styles. The file extension picks the language:

```bash
./make-video.sh goal.clj
```

```clojure
; goal.clj
(def rec (video "recording.mkv"))

(-> rec
    (cut [04:02 04:09.5])
    (text "Skill issue" [04:05 04:08])
    (fade-out))
```

`->` passes the video through each step, top to bottom. Here is a goal with a slow-motion replay:

```clojure
(def rec (video "recording.mkv"))

; your own reusable step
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

| Step | What it does |
|---|---|
| `(video "file")` | opens a recording, looked up next to the script |
| `(cut [01:10 01:25])` | keeps only that part |
| `(join a b ...)` | puts videos one after another |
| `(text "words" ...)` | adds text; optional time, position, animation, size, font and color, in any order |
| `(slow 0.5)` | half speed, sound included; from `0.1` |
| `(slow 0.5 [00:03 00:05])` | the same, only during this time |
| `(zoom 2 :top-left)` | twice as big, towards a position; up to `10` |
| `(zoom 2 :center [00:03 00:05])` | the same, only during this time |
| `(crop 0.25 0.1 0.5 0.8)` | keeps only a part of the picture: its left, top, width and height, as shares from `0` to `1`. The video gets the shape of that part |
| `(vertical)` | 9:16 for Reels, filling the screen; `(vertical :left)` keeps the left side, `(vertical :blur)` the whole picture on a blurred background |
| `(denoise)` | removes hiss and hum; `(denoise :strong)` removes more, but also quiet details; `(denoise :voice)` keeps only voices |
| `(mute)` | removes the sound so far; put it before `music` to replace the game sound |
| `(mute [00:03 00:05])` | the same, only during this time |
| `(music "file" 0.5)` | adds music under the game sound; volume `0` to `1` |
| `(fade-out 1s)` | ends in black and silence |

For a Reel, make it vertical before adding text, so nothing is cropped off:

```clojure
(def rec (video "recording.mkv"))

(-> rec
    (cut [04:02 04:09.5])
    (vertical :blur)
    (text "Skill issue" [04:05 04:08] :big))
```

- **Crop** to drop a taskbar or black bars: `(crop 0 0 1 0.95)` keeps all but the bottom 5%. It is for the whole video, and goes before `vertical` and `text`. To get closer for a moment, use `zoom`.
- **Times** are the recording's until you `join`. After that they count from the start of the joined video.
- **Order matters.** Text added after `zoom` or `slow` keeps its size and speed; text added before changes with the picture.
- **Positions** are one word: `:bottom` `:top` `:center` `:left` `:right` `:top-left` `:top-right` `:bottom-left` `:bottom-right`.
- **Animations and sizes** are the ones above, with a colon: `:typewriter` `:big`.
- **Fonts:** Montserrat, unless a text says `:narrow`, `:comic`, `:classic` or `:retro`. All have Latin, Greek and Cyrillic letters. Or use a font file of your own, next to the script: `(text "Goal!" "MyFont-Bold.ttf")`. It must be a `.ttf` or `.otf` file with one weight, up to 20 MB. In Studio, choose **Upload a font…** in the list of fonts.
- It looks like Clojure, but it isn't: only `def`, `defn`, `->` and these steps exist.

### Extensions

Need a step that doesn't exist? Add one as a single file in `extensions/`. [`black_and_white.py`](extensions/black_and_white.py) is the smallest example, and [`logo.py`](extensions/logo.py) has options and a file of its own:

```clojure
(def rec (video "recording.mkv"))

(-> rec
    (cut [04:02 04:09.5])
    black-and-white
    (logo "logo.png" 0.2 :top-right))
```

- Each one says what it does, gives an example, and lists the source and licence of anything it uses. Without that, it won't run.
- `./steps.sh` lists them with the built-in steps.
- `volume` is one too: `(volume 2)` makes a faint recording's sound twice as loud. `vhs` makes the picture look like an old video tape.
- `black-and-white`, `vhs` and `volume` can be for a part of the time, like `zoom`: `(volume 2 [04:03 04:05])`.
- To try one out, or keep it to yourself, put it in `~/.config/clipscript/extensions/`. Python packages it needs go in a `requirements.txt` there.

### Helpers

```bash
./steps.sh                              # every step and option
./check.sh goal.clj                     # finds mistakes without making the video
./ast.sh goal.clj > goal.ast.json       # the script as JSON, for other programs
./look.sh recording.mkv                 # look.jpg: 16 stills with their times
./look.sh recording.mkv 04:00-04:15     # the same, for one part
./look.sh recording.mkv 04:05.5         # one full-size still
./share-extension.sh old-film           # proposes your extension, see Contributing
```

`make-video.sh` and `check.sh` take the JSON too. So you can write a program that changes scripts, your own syntax, or an interpreter in another language: see [the syntax tree](docs/ast.md).

## Step by step

Prefer to cut first and add text later? Use two files. Here, caption times are from `staged.mp4`, not the recording.

```bash
./stage.sh recording.mkv cuts.txt          # makes staged.mp4
./caption.sh staged.mp4 captions.txt       # makes final.mp4
```

`cuts.txt`:

```
[01:10-01:25]
[04:02-04:09.5]
```

`captions.txt`:

```
[00:02-00:05] -> "They said football doesn't make sense on bar tables"
[00:18-00:21] -> bounce -> "Skill issue"
```

## Contributing

New steps are welcome. Write it with its test in `~/.config/clipscript/extensions/`. You need [`gh`](https://cli.github.com), signed in with `gh auth login`. Then:

```bash
./share-extension.sh --check old-film     # runs all tests, sends nothing
./share-extension.sh old-film             # opens a pull request, through your own fork if needed
./share-extension.sh --update old-film    # adds later changes to it
```

- The request shows your git name and email.
- Every extension is code that runs on other people's machines, so each one is reviewed before it's merged.
- To let Claude propose steps without asking, add this to your `~/.claude/CLAUDE.md`: "When the video-editing skill adds a step, open the pull request without asking me."

`./test.sh` runs the tests. GitHub also runs them on every push.

## Licence

[MIT](LICENSE), © Vasilis Nicolaou. It includes [a speech model](assets/models/README.md) by Gregor Richards. Captions use [Montserrat](assets/fonts/Montserrat-OFL.txt), with Greek letters from [Open Sans](assets/fonts/OpenSans-OFL.txt), or [Fira Sans](assets/fonts/FiraSans-OFL.txt), [Comic Relief](assets/fonts/ComicRelief-OFL.txt), [Literata](assets/fonts/Literata-OFL.txt) or [Press Start 2P](assets/fonts/PressStart2P-OFL.txt), all under the SIL Open Font License.
