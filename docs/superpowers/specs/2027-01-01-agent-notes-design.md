# Notes for an agent: a second mode in Studio

Approved in conversation on 2027-01-01.

## Why

Someone marks the moments that matter and says in plain words what should happen in each. An
agent writes the script from that. Nobody sets effects by hand, and the agent doesn't have to
search a long recording for the right moments.

## What it does

- A switch at the top of the editor: **Edit | Notes**. Both modes share the same clips and cuts,
  and you can switch at any time.
- In Notes, the list of cuts, the player and the timeline stay. The effects and the script make
  way for the note of the chosen cut and, below it, the prompt with a *Copy* button.
- Finishing a cut in Notes puts the cursor in its note. Esc leaves it, back to the shortcuts.
- The prompt follows every change. It covers all cuts of the open clip, in playing order:
  `Scene of interest cut between [04:02 04:09.5]: the note`.
- Times are written as scripts write them, in the recording's time.
- A cut without a note or effects is listed as "no changes".
- Effects already set on a cut or on the whole clip are listed as script steps to keep.
- The prompt names the recording's file, asks the agent to look at each cut before it places a
  zoom or text, and to use the Clipscript skill if it has it.
- Notes are saved with the project, can be undone, and are in the exported zip's project.

## Limits

- Studio doesn't know the recording's folder, only its name. The prompt says so.
- Studio can't open the script that the agent writes.
- Not included: a note for the whole clip, sending the prompt to an agent, reading scripts back.

## Approaches

- **Shared cuts, with a switch (chosen).** You can change your mind, and a cut can have both
  effects and a note. The prompt has to mention the effects.
- **A separate kind of project.** Simpler, but changing your mind means marking the cuts again.

## Left to the builder

- Old projects have no notes and must open as before. The project format stays at version 1.
- The prompt has to work while the clip has no script, for example when a text doesn't fit.
- In the read-only second tab, notes can be read and the prompt copied.
