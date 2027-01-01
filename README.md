# Clipscript

Turn a long recording into a short captioned clip, by writing a small script or by clicking.

- **Script:** say which parts to keep and what happens in them. [Start here](#quick-start).
- **Studio:** a video editor in your browser, with nothing to install. [Open it](https://vaslabs.github.io/clipscript/), or [read more](#studio).
- **Claude:** [install the plugin](#with-claude) and just ask for the video you want.

[![Clipscript Studio: a football clip with two cuts, and the text "What a goal!" on the picture](docs/studio.png)](https://vaslabs.github.io/clipscript/)

## Quick start

You need `ffmpeg` and Python 3.14 or newer. Everything else is set up in a local `.venv` the first time you run a script.

**1. Watch your recording**, note when the good part starts and ends, and write it in `goal.clj`, next to the recording:

```clojure
(def rec (video "recording.mkv"))

(-> rec
    (cut [04:02 04:09.5])
    (text "Skill issue" [04:05 04:08])
    (fade-out))
```

**2. Make the clip:**

```bash
./make-video.sh goal.clj
```

That's it: `final.mp4` has that part of the recording, with the text on top and a fade at the end.

All times are the ones you see while watching the recording.

## Studio

[Clipscript Studio](https://vaslabs.github.io/clipscript/) does the same without a script. Mark your cuts, add effects and save the video. Or switch to Notes, say in words what should happen in each cut, and copy a prompt for your agent to write the script. It needs Chrome.

**Export zip** gives you the whole project with its scripts, to run on the command line, keep as a backup, or open in Studio again.

### What it keeps

Everything stays in your browser. Nothing is uploaded.

| | What is kept |
|---|---|
| **Projects** | your cuts, effects, texts and notes |
| **Music, logos and fonts** | a copy of each file you add |
| **Your recording** | only where it is on your computer, so that Studio can open it again. If you import a zip with the recording inside, a copy |
| **Finished videos and zips** | a temporary copy, while you download them |

- **To delete a project** and the copies that belong to it, click the × next to it under **All projects**, in the menu at the top left. Your recording isn't touched.
- **To delete everything,** clear the browser's data for `vaslabs.github.io`.
- **To keep a project safe,** export its zip. The browser's data can get lost, for example when you clear it.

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

## Scripts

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

### Text

Only the words are required. The rest goes in any order:

```clojure
(def rec (video "recording.mkv"))

(-> rec
    (cut [04:02 04:09.5])
    (text "Just text")
    (text "Everything at once" [04:05 04:08] :top :typewriter :big :comic "#ffd400"))
```

| | Options | Without it |
|---|---|---|
| **Time** | `[04:05 04:08]` | the whole video |
| **Position** | `:bottom` `:top` `:center` `:left` `:right` `:top-left` `:top-right` `:bottom-left` `:bottom-right` | `:bottom` |
| **Animation** | `:pop` `:fade-in` `:bounce` `:typewriter` `:slide-up` `:slide-down` `:slide-left` `:slide-right` `:none` | `:pop` |
| **Size** | `:small` `:big` | in between |
| **Font** | `:narrow` `:comic` `:classic` `:retro`, or a file of your own | Montserrat |
| **Color** | a hex code, such as `"#ffd400"` | white |

- **Your own font** goes next to the script: `(text "Goal!" "MyFont-Bold.ttf")`. It must be a `.ttf` or `.otf` file with one weight, up to 20 MB. In Studio, choose **Upload a font…** in the list of fonts.
- **Letters:** the built-in fonts have Latin, Greek and Cyrillic. Emoji don't work.
- Texts shown at the same time need different positions, or they overlap.

### Good to know

- **Times** are `MM:SS` or `HH:MM:SS`, and decimals work: `00:09.5`. They are the recording's until you `join`. After that they count from the start of the joined video.
- **Order matters.** Text added after `zoom` or `slow` keeps its size and speed; text added before changes with the picture.
- **Crop** to drop a taskbar or black bars: `(crop 0 0 1 0.95)` keeps all but the bottom 5%. It is for the whole video, and goes before `vertical` and `text`. To get closer for a moment, use `zoom`.
- **Notes** to yourself start with `;`.
- **To choose the output name,** add it at the end: `./make-video.sh goal.clj intro.mp4`
- **Phone videos** work, upright ones too. If a recording is damaged, you'll get a warning with your video.
- **Mistakes** are shown with their line and column:

  ```
  error: goal.clj:5:39: unknown option :wobble; the options are :bottom, :top, ...
  ```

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

## Deprecated: `.txt` files

The first version of Clipscript used text files. They still work, but they will be removed, and they don't get anything new. Please use [`.clj` scripts](#quick-start) instead.

**`clip.txt`** has the parts to keep, with the texts below each one. Times are the recording's:

```
[01:10-01:25]
  [01:12-01:15] -> "They said football doesn't make sense on bar tables"

[04:02-04:09.5]
  [04:05-04:08] -> bounce -> "Skill issue"
```

```bash
./make-video.sh recording.mkv clip.txt             # makes final.mp4
./make-video.sh recording.mkv clip.txt intro.mp4   # with another name
```

**`cuts.txt` and `captions.txt`** do it in two steps. Times in `captions.txt` are from `staged.mp4`:

```bash
./stage.sh recording.mkv cuts.txt          # makes staged.mp4
./caption.sh staged.mp4 captions.txt       # makes final.mp4
```

`cuts.txt` has one time on each line, such as `[01:10-01:25]`. `captions.txt` has lines like those below a part in `clip.txt`.

**Captions** in these files:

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

Lines starting with `#` are ignored. A caption has to fit inside the part above it.

## Licence

[MIT](LICENSE), © Vasilis Nicolaou. It includes [a speech model](assets/models/README.md) by Gregor Richards. Captions use [Montserrat](assets/fonts/Montserrat-OFL.txt), with Greek letters from [Open Sans](assets/fonts/OpenSans-OFL.txt), or [Fira Sans](assets/fonts/FiraSans-OFL.txt), [Comic Relief](assets/fonts/ComicRelief-OFL.txt), [Literata](assets/fonts/Literata-OFL.txt) or [Press Start 2P](assets/fonts/PressStart2P-OFL.txt), all under the SIL Open Font License.
