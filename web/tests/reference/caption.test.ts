import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { type Animation, TEXT_SIZES } from '../../src/model/project.ts'
import { animationState } from '../../src/render/animate.ts'
import { captionFits, layoutCaption, type Measure } from '../../src/render/caption.ts'
import { WIDTHS } from '../../src/render/widths.ts'
import { askPython, caption, type Case, CASES, MOMENTS, type PythonLayout } from './captions.ts'
import { tool } from './command-line.ts'
import { randomNumbers } from './random.ts'

let python: Awaited<ReturnType<typeof askPython>>
beforeAll(async () => { python = await askPython(CASES, MOMENTS) }, 60_000)

/** Answers with Python's own measurements, and fails for anything Python didn't measure. */
function replay({ measured }: PythonLayout): Measure {
  return (text, size) => {
    const found = measured[`${size} ${text}`]
    if (!found) throw new Error(`Python never measured ${JSON.stringify(text)} at ${size}`)
    const [width, left, top, right, bottom] = found
    return { width, left, top, right, bottom }
  }
}

test('given the same measurements, a caption is laid out exactly as by Python', () => {
  expect(CASES.length).toBeGreaterThan(500)
  CASES.forEach(({ effect, width, height }, i) => {
    const { measured: _, ...expected } = python.layouts[i]!
    if (expected.error) throw new Error(expected.error)
    const { lines, color: _color, ...rest } = layoutCaption(effect, width, height, replay(python.layouts[i]!))
    expect({ ...rest, lines: lines.map((line) => line.text) }, JSON.stringify(CASES[i]))
      .toEqual({ ...expected, lines: expected.lines.map(([text]) => text) })
    lines.forEach((line, n) => {
      expect(line.x).toBeCloseTo(expected.lines[n]![1], 9)
      expect(line.baseline).toBeCloseTo(expected.lines[n]![2], 9)
    })
  })
})

test('animations move as in Python', () => {
  MOMENTS.forEach(([name, elapsed, duration, characters], i) => {
    const { alpha, dx, dy, scale, reveal } =
      animationState(name as Animation, elapsed, duration, characters)
    python.states[i]!.forEach((value, n) =>
      expect(Math.abs([alpha, dx, dy, scale, reveal][n]! - value), `${MOMENTS[i]}`).toBeLessThan(1e-9))
  })
})

test('the widths are those of the font', async () => {
  const { ok, output } = await tool('run-python.sh',
    [join(import.meta.dirname, 'characters.py'), '--widths'])
  expect(ok, output).toBe(true)
  expect(WIDTHS === output.trim()).toBe(true)
}, 60_000)

test('random captions in small frames: never accepted if Python refuses', async () => {
  const random = randomNumbers(20261229)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const words = ('What a save by the goalkeeper AVATAR To "11" 1.5 Très Ещё гол je j il Wow! a I // '
    + 'office Type Yo, (j) waffle ΓΚΟΛ Τι απόκρουση Γιάννης ΤΑΥΤΑ Ώρα').split(' ')
  const cases = Array.from({ length: 300 }, (): Case => {
    const [width, height] = pick([[160, 90], [90, 160], [96, 54], [120, 120]] as const)
    const count = 1 + Math.floor(random() * width * height / 220)
    return {
      width, height, effect: caption(Array.from({ length: count }, () => pick(words)).join(' '),
        { size: pick(TEXT_SIZES) }),
    }
  })
  const { layouts } = await askPython(cases, [], false)
  const ours = cases.map(({ effect, width, height }) => captionFits(effect, width, height))
  const refused = layouts.filter(({ error }) => error).length
  expect(refused).toBeGreaterThan(5)
  expect(cases.filter((_, i) => ours[i] && layouts[i]!.error)).toEqual([])
  // Refused only by us, to be safe. These texts are near the limit, in tiny frames; ordinary
  // ones are in tests/unit/caption.test.ts.
  expect(ours.filter((fits) => !fits).length - refused).toBeLessThan(75)
}, 60_000)

test('captions people would write, in ordinary frames: always the same verdict', async () => {
  const random = randomNumbers(40)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const words = ('What a save by the goalkeeper in the last minute GOAL! UNBELIEVABLE "Again," '
    + 'Très bien Ещё раз гол 100% 3-2 congratulations Donaudampfschifffahrtsgesellschaft '
    + 'I // AVATAR office ΓΚΟΛ Τι απόκρουση Γιάννης ΤΑΥΤΑ Ώρα').split(' ')
  const frames = [[1920, 1080], [1080, 1920], [1280, 720], [1080, 1080], [640, 360], [320, 180]] as const
  const cases = Array.from({ length: 200 }, (): Case => {
    const [width, height] = pick(frames)
    const count = 1 + Math.floor(random() * 40)
    return {
      width, height, effect: caption(Array.from({ length: count }, () => pick(words)).join(' '),
        { size: pick(TEXT_SIZES) }),
    }
  })
  // Far too long, so that both verdicts occur. The tests with tiny frames look close to the limit.
  for (let i = 0; i < 4; i++) {
    const long = Array.from({ length: 400 + i * 50 }, () => pick(words)).join(' ')
    cases.push({ width: 320, height: 180, effect: caption(long, { size: pick(TEXT_SIZES) }) })
  }
  const { layouts } = await askPython(cases, [], false)
  expect(layouts.filter(({ error }) => error)).toHaveLength(4)
  expect(cases.filter(({ effect, width, height }, i) =>
    captionFits(effect, width, height) === Boolean(layouts[i]!.error))).toEqual([])
}, 60_000)

test('the longest captions that we accept are accepted by Python', async () => {
  const cases: Case[] = []
  const texts = ['What a save, and 3 more: "Très bien!" Ещё раз. ', 'w', 'AVATAR ', 'il1 ', '. / ', '""11 ',
    'Τι γκολ, Γιάννη! ', 'ΓΑ ', 'Ύ '.normalize('NFD')]
  for (const [width, height] of [[160, 90], [90, 160], [320, 180]] as const) {
    for (const text of width === 320 ? texts.slice(0, 1) : texts) {
      const fitting = Array.from({ length: 2000 / text.length }, (_, i): Case =>
        ({ effect: caption(text.repeat(i + 1).trim()), width, height }))
        .filter(({ effect }) => captionFits(effect, width, height))
      cases.push(...fitting.slice(-3))
    }
  }
  expect(cases.length).toBeGreaterThan(30)
  const { layouts } = await askPython(cases, [], false)
  expect(cases.filter((_, i) => layouts[i]!.error)).toEqual([])
}, 60_000)
