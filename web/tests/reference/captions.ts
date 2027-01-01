/** Captions to compare with Python, in Node and in Chrome. */
import { join } from 'node:path'
import { ANIMATIONS, type Effect, POSITIONS, TEXT_SIZES } from '../../src/model/project.ts'
import { tool } from './command-line.ts'

export type TextEffect = Extract<Effect, { type: 'text' }>
export type Case = { effect: TextEffect; width: number; height: number }
export type PythonLayout = {
  x: number; y: number; width: number; height: number; size: number; stroke: number
  outline: string; lines: [text: string, x: number, baseline: number][]
  error?: string
  /** "size text" to [advance, left, top, right, bottom]. */
  measured: Record<string, [number, number, number, number, number]>
}

const WORDS = [
  'Skill issue', 'Again.', 'AVATAR To Te Wa (j "1" ./', 'Très bien, ça marche à Noël! Ñandú',
  'Ещё раз: какой гол!', 'office waffle final fjord', 'What a save by the goalkeeper in the last minute',
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen',
  'Donaudampfschifffahrtsgesellschaftskapitän', 'a', 'GOOOOOOOAL '.repeat(12).trim(),
  'ΓΚΟΛ by Γιάννης 2-1', 'Τι απόκρουση από τον τερματοφύλακα στο τελευταίο λεπτό',
  // As pasted from a Mac, with the accents apart.
  'Ύστερα από την απόκρουση, ΕΥΧΑΡΙΣΤΩ Γιάννη!'.normalize('NFD'),
]
const FRAMES = [[1920, 1080], [1080, 1920], [1280, 720], [320, 180], [1080, 1080], [1440, 1080]] as const

export function caption(words: string, more: Partial<TextEffect> = {}): TextEffect {
  return {
    id: 't', type: 'text', words, position: 'bottom', animation: 'none', size: 'default',
    color: '#ffffff', ...more,
  }
}

/** All words in all frames and sizes; the nine positions take turns, and all meet each frame. */
export const CASES: Case[] = FRAMES.flatMap(([width, height], f) => WORDS.flatMap((words, w) =>
  TEXT_SIZES.flatMap((size, s) => [0, 1, 2].map((p) => ({
    width, height, effect: caption(words, {
      size, position: POSITIONS[(p * 3 + w + s + f) % POSITIONS.length]!,
      color: ['#ffffff', '#ffd400', '#101010', '#00f', '#3c3c3c'][(w + p) % 5]!,
    }) })))))

export type Moment = [animation: string, elapsed: number, duration: number, characters: number]
export const MOMENTS: Moment[] = ANIMATIONS.flatMap((animation) =>
  [0.1, 0.5, 2, 7.3].flatMap((duration) => [1, 11, 80].flatMap((characters) =>
    Array.from({ length: 41 }, (_, i): Moment =>
      [animation, duration * i / 40, duration, characters]))))

const PLACES: Record<string, [string, string]> = {
  center: ['center', 'center'], left: ['center', 'left'], right: ['center', 'right'],
  top: ['top', 'center'], bottom: ['bottom', 'center'],
}

/** `record` also gives every measurement, which takes long for long captions. */
export async function askPython(cases: Case[], states: Moment[] = [], record = true) {
  const layouts = cases.map(({ effect, width, height }) => {
    const [vertical, horizontal] = PLACES[effect.position] ?? effect.position.split('-')
    const color = effect.color.length === 4 ? effect.color.replace(/[^#]/g, '$&$&') : effect.color
    return { words: effect.words, size: effect.size, ...(effect.font && { font: effect.font }), color, vertical, horizontal, width, height }
  })
  const { ok, output } = await tool('run-python.sh', [join(import.meta.dirname, 'captions.py')],
    undefined, JSON.stringify({ layouts, states, record }))
  if (!ok) throw new Error(output)
  return JSON.parse(output) as {
    layouts: PythonLayout[]; states: [number, number, number, number, number][] }
}
