/** Why a clip has no script, for the page and for the note in the zip. */
import type { Clip } from '../model/project.ts'
import type { ScriptProblem } from './generate.ts'

const LONGEST = 24
/** Someone's words in a sentence, shortened if they are long. */
export function quoted(words: string): string {
  const all = [...words.trim()]
  return `“${all.length > LONGEST ? `${all.slice(0, LONGEST - 1).join('').trim()}…` : all.join('')}”`
}

function effectAt({ parts, finish }: Clip, { partId, effectId }: NonNullable<ScriptProblem['at']>) {
  return (parts.find((one) => one.id === partId)?.effects ?? finish).find((one) => one.id === effectId)
}

/** What a problem is about, in a word. */
export function kindAt(clip: Clip, at: NonNullable<ScriptProblem['at']>): 'text' | 'crop' | 'cut' {
  return !at.effectId ? 'cut' : effectAt(clip, at)?.type === 'crop' ? 'crop' : 'text'
}

/** Names the text, crop or cut that needs a change. */
export function whyNoScript(clip: Clip, { message, at }: ScriptProblem): string {
  if (!at?.effectId) return message
  const index = clip.parts.findIndex((one) => one.id === at.partId)
  const effect = effectAt(clip, at)
  const what = effect?.type === 'text' ? quoted(effect.words) : effect?.type === 'crop' ? 'The crop' : 'A text'
  return `${what} ${index < 0 ? 'on the whole clip' : `in cut ${index + 1}`}: ${message}.`
}
