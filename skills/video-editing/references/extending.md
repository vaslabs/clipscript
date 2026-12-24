# Adding a step

An extension is one Python file that adds one step for everyone. TOOL is the folder
named in SKILL.md; PERSONAL is the folder `steps.sh` prints at the end. If a file for
your step is already there, it is someone's work: read it and use another name.

## 1. Write it

Read `TOOL/extensions/black_and_white.py` (one filter) or `TOOL/extensions/logo.py`
(options, a file and a second picture), and the comments in
`TOOL/advanced/extension.py`. An optional number is
`video, amount = call.take(Video, float, optional=1)`, which is `None` when left out.
A generated picture or noise is `graph.add([], "color=...")`. For an effect during a time range, take a `Range` and use
`span = videos.inside(video, wanted)`, which raises `ScriptError` if it is outside;
`video.position(span.start)` is then the second at which it is seen, also after `slow`.
Filters that count frames need `fps={video.fps}` before them; some count from 1. Scale sizes with
`min(video.width, video.height)`. Then write
`PERSONAL/old_film.py` for the step `old-film`. It works as soon as it is there.

- Make it general: strengths, colors and positions are options with good defaults.
  Nothing from this user's project goes in it: no names, texts, paths or footage.
- One step does one thing. Captions, cuts and music stay in the script.
- `usage`, `about` and `example` are what others see in `steps.sh`. The example has
  `rec`, a 6-second recording with sound, and a file `picture.png`.
- Files it needs, such as a model, go in `PERSONAL/old_film/`; find them with
  `Path(__file__).parent`. Python packages go in `PERSONAL/requirements.txt`, with
  exact versions.

## 2. State where things come from

List every library, model, font, picture or piece of copied code in `uses`, with its
`https://` source and licence. Read the licence at the source; don't recall it.
`uses=[]` says it only needs ffmpeg and this project.

If the tool refuses a licence, or none is stated, **stop and ask the user**, telling
them what the licence asks for. Only they can approve it, knowing the licence: "just
use that" or "for the whole team" is not approval if they haven't mentioned it.
Record who approved it and why in `approved=`.

Without an answer, leave it out of the step and out of this video. Make the effect
your own way from ffmpeg's filters, without copying its code or settings, and tell the
user that you did, why, and that it may look different.

## 3. Test it

Write `PERSONAL/test_ext_old_film.py`, modelled on `TOOL/tests/test_ext_logo.py`: it
makes a small video and checks that the picture or sound really changed. Generate
the footage, as `make_clip` does.

Use the step in the user's script, make the video, and look at the result.

## 4. Offer it to everyone

Finish the video first. Then check that the step is ready to share, which sends nothing:

```bash
bash "TOOL/share-extension.sh" --check old-film    # add numpy==2.4.6 etc. if needed
```

End your answer by asking: "Shall I propose the new step to the Clipscript project? It
would show your git name and email." Send it only after a yes. If the user has already
agreed to this for every step, in their CLAUDE.md for example, that is the yes.

```bash
bash "TOOL/share-extension.sh" old-film                    # if they can push to the project
bash "TOOL/share-extension.sh" --fork git@gitlab.com:THEIR-NAME/clipscript.git old-film
bash "TOOL/share-extension.sh" --update old-film           # later changes, while it is open
```

This runs all tests and opens a merge request with only the extension, its folder and its
test. Without permission to push, it needs a fork, which the user makes on GitLab.

Tell the user, with the merge request link it prints. If it says that no link came
back, give them the branch name and ask them to check GitLab. If it fails because of
the extension, fix that. If it fails because of access or the network, say so: the step
keeps working for this user, and the command can be run again later.
