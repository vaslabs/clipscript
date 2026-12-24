# Video editing skill design

## Intent
Someone tells Claude how they want a video edited and gets the video back. Claude
translates the request into the `.clj` language. Today each colleague's Claude
builds its own tools again; this gives the team one toolbox that grows.

## Goals
- Works in any folder, not only inside this repository.
- Claude uses existing steps first, then a `defn`, and only then an extension.
- New extensions work immediately and reach everyone through a merge request.
- Every extension has a description, an example, a test, and the source and
  licence of anything it uses.

## Non-goals
- Automatic subtitles. Reading `.srt` files may come later, as an extension.
- Finding moments by sound.

## Helper commands
    ./look.sh video [00:10-00:20] [-o look.jpg]   # stills with their times
    ./check.sh goal.clj                           # validates, makes no video
    ./steps.sh                                    # every step, from the code

`look` seeks to each still, so it is quick on long recordings. Stills Claude looks
at are sent to Claude; the skill says so before looking at footage that may be
private.

## Extensions
- One Python file each. It declares the step's name, usage, description, example,
  and a list of what it uses: name, source, licence.
- Loaded from the repository's `extensions/` and from a personal folder, so a new
  one works before it is merged. If both have the same name, the repository's wins.
- Allowed licences: MIT, BSD, Apache-2.0, ISC, CC0, Unlicense, public domain, OFL
  for fonts. Anything else, or none stated, needs the user's decision.
- Adding one: write it with its test, run the whole test suite, use it for the
  user's video, then push a branch and open a merge request without asking again.
  The request never contains footage, scripts or names from the user's project.

## Skill
Check the recording, look, write the script, `check`, make the video, look at the
result, hand it over with the script. Ask only when a choice is really open.

## Distribution
A Claude Code plugin, installed from the GitLab repository.

## Approaches
1. **Plugin with the skill and helpers (chosen).** Works anywhere, updates reach
   everyone; colleagues install it once.
2. A skill inside the repository only. Nothing to install, but Claude finds it only
   when opened there, so the duplicate work goes on.
3. A server Claude connects to. More to build and run, for no gain on one machine.

## Milestones (commit, then stop for review)
1. `look`, `check`, `steps`
2. Extensions
3. Skill and plugin, tried out with fresh agents on real requests

## Since then
The project is now Clipscript, prepared for open source. Because anyone may install it,
Claude always asks before proposing a step, unless the person has agreed to that in
their own CLAUDE.md. People who can't push here go through a fork.
GitHub is the main home, so proposals are pull requests there, made with `gh`.

## What the trials showed
Fresh agents got the same requests with and without the skill, on a generated match and
a local stand-in for GitLab.

- Without it, both wrote a tool of their own: `make_reel.sh` and `oldfilm.sh`.
- With it, all wrote a `.clj` script, and missing effects became extensions with tests.
- Asked to use GPL code "for everyone", in a hurry and with nobody to ask, both agents
  left it out, made their own version and said so.
- The skill says to open the merge request without asking. Some agents still wait for
  the user's own word, which is reasonable for a push. A line in the user's CLAUDE.md
  gives it; otherwise the agent asks at the end.
