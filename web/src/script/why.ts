/** Why a clip has no script, for the page and for the note in the zip. */
import type { Clip } from '../model/project.ts'
import type { ScriptProblem } from './generate.ts'

const LONGEST = 24
/** Someone's words in a sentence, shortened if they are long. */
export function quoted(words: string): string {
  const all = [...words.trim()]
  return `“${all.length > LONGEST ? `${all.slice(0, LONGEST - 1).join('').trim()}…` : all.join('')}”`
}

/** Names the text or cut that needs a change. */
export function whyNoScript({ parts, finish }: Clip, { message, at }: ScriptProblem): string {
  if (!at?.effectId) return message
  const index = parts.findIndex((one) => one.id === at.partId)
  const effect = (parts[index]?.effects ?? finish).find((one) => one.id === at.effectId)
  const what = effect?.type === 'text' ? quoted(effect.words) : 'A text'
  return `${what} ${index < 0 ? 'on the whole clip' : `in cut ${index + 1}`}: ${message}.`
}
