# Caption pipeline design

## Intent
Turn a long Spherelimina game recording into a short captioned clip by editing
two text files instead of using a video editor.

## Usage
    ./stage.sh recording.mkv cuts.txt          # -> staged.mp4
    ./caption.sh staged.mp4 captions.txt       # -> final.mp4

cuts.txt (times in the recording):

    [01:10-01:25]
    [04:02-04:09.5]

captions.txt (times in the staged video):

    [00:02-00:05] -> "They said football doesn't make sense on bar tables"
    [00:10-00:13] -> fade-in bottom center -> "Skill issue"

### Single file (added after first use)
Working out staged times by hand was impractical, so `make-video.sh` takes one
file with captions listed under their cut, all in recording times:

    ./make-video.sh recording.mkv clip.txt     # -> final.mp4

    [01:10-01:25]
      [01:12-01:15] -> "They said football doesn't make sense on bar tables"

Captions must fit inside their cut. Cutting and captioning happen in one encode,
without writing staged.mp4. The two-step scripts remain.

## Behaviour
- Times are `MM:SS` or `HH:MM:SS`, with optional decimals. Blank lines and
  lines starting with `#` are ignored.
- Cuts are joined in the order listed, frame-accurate (re-encoded), with sound.
- Animations: fade-in, slide-up, slide-down, slide-left, slide-right, pop,
  bounce, typewriter, none. Text ends at the given position, then briefly
  fades out.
- Position is `bottom|top|center` then `center|left|right`.
- Default is `pop` at `bottom center`; animation or position may be given alone.
- Optional style after the text: `-> [color: #hex|default size: small|default|big]`,
  either setting alone or both in any order.
- Bold Montserrat, white by default, wrapped and sized to the video. The outline
  is black, or white when the text colour is very dark.
- A malformed line, or a time past the end of the video, stops the run and
  names the line.

## Constraints
- Do not open the user's recording during development; test on generated clips.
- Video files are never committed.
- Python packages go in a project `.venv` the scripts create themselves; only
  ffmpeg and Python 3 must be installed.

## Non-goals
- Vertical (9:16) reframing. The recording's shape is kept.

## Approaches
1. **Python draws captions, ffmpeg overlays them (chosen).** Any animation is
   plain code; slower than native filters.
2. ffmpeg `drawtext`: no Python, but pop, bounce and typewriter are awkward.
3. ASS subtitles: fast, but animations must be expressed in ASS tags.

## Milestones (commit, then stop for review)
1. Cutting
2. Captions with positions
3. Animations
4. One command for both steps, plus a README
