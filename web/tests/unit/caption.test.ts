import { describe, expect, test } from 'vitest'
import { addEffect, effectContext } from '../../src/model/edit.ts'
import { type Effect, newEffect } from '../../src/model/project.ts'
import { roundEven } from '../../src/model/time.ts'
import {
  captionFits, CaptionProblem, coveredMargins, layoutCaption, type Measure, revealed,
} from '../../src/render/caption.ts'
import { widthOf } from '../../src/render/widths.ts'
import { generateScript } from '../../src/script/generate.ts'
import { goal, match, part, projectWith, text } from './samples.ts'

type TextEffect = Extract<Effect, { type: 'text' }>
/** Every character is half as wide as it is high. */
const simple: Measure = (value, size) => {
  const width = value.length * size / 2
  return { width, left: 0, top: -0.8 * size, right: width, bottom: 0.2 * size }
}
const words = (value: string, more: object = {}) => text('t', value, more) as TextEffect

test('halves are rounded to the even number, as Python does', () => {
  expect([0.5, 1.5, 2.5, 2.4, 2.6, -0.5, 7].map(roundEven)).toEqual([0, 2, 2, 2, 3, 0, 7])
})

const at = (position: string, width: number, height: number) =>
  layoutCaption(words('Hi', { position }), width, height, simple)

test('text keeps clear of what phone apps cover', () => {
  expect(at('top', 1080, 1920).y).toBe(269)
  const low = at('bottom', 1080, 1920)
  expect(low.y + low.height).toBe(1920 - 384)
  expect(at('top', 1920, 1080).y).toBe(76)
  expect(at('left', 1920, 1080).x).toBe(96)
})

const lay = (value: string) => () => layoutCaption(words(value), 1920, 1080, simple)

test('only phone-shaped pictures have covered margins', () => {
  expect(coveredMargins(1080, 1920)).toEqual([269, 384])
  expect(coveredMargins(1080, 2400)).toEqual([336, 480])
  expect(coveredMargins(1081, 1920)).toBeNull()
  expect(coveredMargins(1920, 1080)).toBeNull()
})

test('refuses what Python refuses, in the same words', () => {
  expect(lay('GOAL 🎉')).toThrow(new CaptionProblem('the caption font has no character 🎉'))
  expect(lay('w'.repeat(5000))).toThrow('the caption is too long to fit in the frame')
  expect(lay(' \n ')).toThrow('the text is empty')
})

test('words are laid out as the script writes them', () => {
  expect(layoutCaption(words(' one\n two '), 1920, 1080, simple).lines.map((line) => line.text))
    .toEqual(['one two'])
})

test('the typewriter shows whole characters', () => {
  const lines = [{ text: 'één', x: 0, baseline: 0 }, { text: '𝔸b', x: 5, baseline: 9 }]
  const shown = (share: number) => revealed(lines, share).map((line) => line.text)
  expect(shown(0)).toEqual(['', ''])
  expect(shown(0.5)).toEqual(['éé', ''])
  expect(shown(0.8)).toEqual(['één', '𝔸'])
  expect(shown(1)).toEqual(['één', '𝔸b'])
})

test('ordinary captions always fit in ordinary frames', () => {
  const sentence = 'What a save by the goalkeeper in the very last minute of the "Sunday" match! '
  for (const [width, height] of [[1920, 1080], [1080, 1920], [1280, 720], [640, 360]] as const)
    for (const size of ['small', 'default', 'big'] as const)
      for (let length = 1; length < 1200; length += 7)
        if (!captionFits({ words: sentence.repeat(20).slice(0, length), size }, width, height))
          expect.fail(`${length} characters, ${size}, ${width}x${height}`)
})

test.each([
  ['capitals', 'WHAT A SAVE BY THE GOALKEEPER IN THE VERY LAST MINUTE OF THE MATCH! '],
  ['long words', 'Donaudampfschifffahrtsgesellschaftskapitän Rindfleischetikettierungsgesetz '],
  ['long words in capitals', 'UNBELIEVABLE GOALKEEPING CONGRATULATIONS EVERYONE '],
])('so do %s, up to 1,200 characters', (_, sentence) => {
  for (const [width, height] of [[1920, 1080], [1080, 1920]] as const)
    for (const size of ['small', 'default', 'big'] as const)
      for (let length = 1; length <= 1200; length += length < 1194 ? 7 : 1)
        if (!captionFits({ words: sentence.repeat(30).slice(0, length), size }, width, height))
          expect.fail(`${length} characters, ${size}, ${width}x${height}`)
})

test('a huge caption is refused at once, also while typing', () => {
  const project = goal()
  project.clips[0]!.finish.push(text('x', 'what a save '.repeat(100_000)))
  const started = performance.now()
  expect(() => generateScript(project, 'goal')).toThrow('too long')
  expect(performance.now() - started).toBeLessThan(1000)
})

const script = (project: ReturnType<typeof goal>) => () => generateScript(project, 'c')

describe('a caption too long for the frame stops the script', () => {
  const long = 'what a save '.repeat(200)
  const small = { ...match, width: 320, height: 180 }
  const clip = (effects: Effect[], finish: Effect[] = [], media = small) =>
    projectWith([{ id: 'c', name: 'C', parts: [part('p', 1, 5, effects)], finish }], [media])
  const vertical: Effect = { id: 'v', type: 'vertical', fit: 'center' }

  test('in a cut and in the finish, at the size the picture has there', () => {
    const refusal = 'the caption is too long to fit in the frame'
    expect(script(clip([text('t', long)]))).toThrow(refusal)
    expect(script(clip([], [text('t', long)]))).toThrow(refusal)
    expect(script(clip([vertical, text('t', long)]))).not.toThrow()
    expect(script(clip([vertical], [text('t', long)]))).not.toThrow()
    expect(script(clip([text('t', long), vertical]))).toThrow(refusal)
  })
  test('unless the size of the recording is not known yet', () => {
    const { width: _, height: _height, ...unknown } = small
    expect(script(clip([text('t', long)], [], unknown as typeof small))).not.toThrow()
  })
})

const add = (project: ReturnType<typeof goal>, partId: string | undefined, moment: number) => {
  const place = { clipId: 'goal', ...(partId && { partId }) }
  const effect = newEffect('text', effectContext(project, place, { at: moment }))
  expect(addEffect(project, place, effect)).toBeTruthy()
  return (effect as TextEffect).range
}

test('new text lasts 2 s as watched', () => {
  expect(add(goal(), 'p1', 1870)).toEqual({ start: 1870, end: 1872 })
  // p2 runs at half speed, from 1872 to 1874.
  expect(add(goal(), 'p2', 1872)).toEqual({ start: 1872, end: 1873 })
  expect(add(goal(), 'p2', 1873.5)).toEqual({ start: 1873.5, end: 1874 })
  const slowed = goal()
  slowed.clips[0]!.finish.push({ id: 'a', type: 'slow', factor: 0.5 }, { id: 'b', type: 'slow', factor: 0.5 })
  expect(add(slowed, undefined, 3)).toEqual({ start: 3, end: 3.5 })
  // Slow motion for the whole clip slows its cuts too.
  expect(add(slowed, 'p1', 1870)).toEqual({ start: 1870, end: 1870.5 })
  expect(add(slowed, 'p2', 1872)).toEqual({ start: 1872, end: 1872.25 })
})

test('accents take the same room together and apart', () => {
  for (const letters of ['Ύ Ί', 'ά ΐ', 'é Ñ'])
    expect(widthOf(letters.normalize('NFD'))).toBe(widthOf(letters))
})
