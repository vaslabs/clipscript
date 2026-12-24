# Instagrammer

Turn a long recording into a short captioned clip by editing two text files.

```
recording.mkv ── cuts.txt ──▶ staged.mp4 ── captions.txt ──▶ final.mp4
```

## Quick start

You need `ffmpeg` and Python 3. Everything else is set up in a local `.venv` the first time you run a script.

**1. Pick the good parts.** Put them in `cuts.txt`, in the order you want them:

```
[01:10-01:25]
[04:02-04:09.5]
```

```bash
./stage.sh recording.mkv cuts.txt
```

**2. Watch `staged.mp4`** and note when each caption should appear.

**3. Add the text.** Put it in `captions.txt`, using times from `staged.mp4`:

```
[00:02-00:05] -> "They said football doesn't make sense on bar tables"
[00:10-00:13] -> fade-in bottom center -> "Skill issue"
```

```bash
./caption.sh staged.mp4 captions.txt
```

Your clip is `final.mp4`.

**Changed something?** Run both steps at once:

```bash
./make-video.sh recording.mkv cuts.txt captions.txt
```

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
- To choose the output name, add it at the end: `./stage.sh recording.mkv cuts.txt intro.mp4`
- Captions shown at the same time need different positions, or they overlap.
- Emoji aren't supported.
- If a line has a mistake, you'll be told which one:

  ```
  error: captions.txt:2: unknown animation wobble; choose from fade-in, slide-up, ...
  ```

## Tests

```bash
./test.sh
```

GitLab runs these on every push.

Captions use [Montserrat](assets/fonts/Montserrat-OFL.txt), under the SIL Open Font License.
