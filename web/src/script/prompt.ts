/** A clip's cuts and notes as a prompt, from which an agent writes the script. */
import type { Id, Project } from '../model/project.ts'
import { scriptPieces } from './generate.ts'

const keep = (steps: readonly string[]) => `already set, keep: ${steps.join(' ')}`

/** What to do in a cut. Further lines line up below the first. */
function wishes(note: string | undefined, steps: readonly string[]): string {
  const wish = note?.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n   ')
  return (wish || (steps.length ? 'no changes of its own' : 'no changes'))
    + (steps.length ? `\n   ${keep(steps).replace('a', 'A')}` : '')
}

/** The prompt, or null if the clip has no cuts. */
export function promptFor(project: Project, clipId: Id): string | null {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip?.parts.length) return null
  const { cuts, finish } = scriptPieces(project, clipId)
  const nameOf = (id: Id) => `"${project.media.find((one) => one.id === id)?.name ?? 'a missing file'}"`
  const names = [...new Set(clip.parts.map((part) => nameOf(part.mediaId)))]
  const several = names.length > 1
  const list = clip.parts.map((part, i) => {
    const { times, steps } = cuts[i]!
    return `${i + 1}. Scene of interest cut between ${times}${several ? ` of ${nameOf(part.mediaId)}` : ''}: ${
      wishes(part.note, steps)}`
  })
  return [
    `Write a Clipscript script (.clj) that makes a video from ${names.join(' and ')}.`,
    'Use the Clipscript video-editing skill if you have it. Otherwise, get Clipscript from '
    + 'https://github.com/vaslabs/clipscript and read its skill first. '
    + (several ? "The recordings should be in the folder you work in. If they aren't there, ask me where they are."
      : "The recording should be in the folder you work in. If it isn't there, ask me where it is."),
    "Join these cuts in this order. Their times are the recording's, written as scripts write them. "
    + 'Look at the recording in each cut before you place a zoom or a text.',
    list.join('\n'),
    ...(finish.length ? [`For the whole video, after joining, ${keep(finish)}\n`
      + 'Times in these steps count from the start of the joined video. Move them if your changes '
      + 'make it longer or shorter.'] : []),
  ].join('\n\n') + '\n'
}
