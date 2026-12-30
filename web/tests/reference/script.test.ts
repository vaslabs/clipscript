import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { addEffect } from '../../src/model/edit.ts'
import { type Effect, MAX_EFFECTS, type Media, parseProject, type Project } from '../../src/model/project.ts'
import { clipLength, floorToMillisecond, joinedLength } from '../../src/model/time.ts'
import { missingCharacter } from '../../src/script/characters.ts'
import { generateScript } from '../../src/script/generate.ts'
import { part, projectWith, text } from '../unit/samples.ts'
import { inParallel, makeMedia, reportedLength, temporaryFolder, tool } from './command-line.ts'
import { randomNumbers, randomProject } from './random.ts'

const folder = temporaryFolder()
let media: Media[] = []
beforeAll(() => { media = makeMedia(folder.path) }, 60_000)
afterAll(() => folder.remove())

async function check(name: string, project: Project) {
  const script = generateScript(project, project.clips[0]!.id)
  const path = join(folder.path, `${name}.clj`)
  writeFileSync(path, script)
  return { script, ...await tool('check.sh', [path]) }
}

const effects = (id: string, count: number): Effect[] => Array.from({ length: count }, (_, i) =>
  i % 2 ? { id: `${id}${i}`, type: 'volume', amount: 1 } : { id: `${id}${i}`, type: 'vhs', strength: 1 })

const crowded = (cuts: number, each: number) => projectWith([{
  id: 'c', name: 'C', finish: effects('f', MAX_EFFECTS), parts: Array.from({ length: cuts }, (_, i) =>
    ({ ...part(`p${i}`, 1, 2, effects(`p${i}e`, each)), mediaId: media[0]!.id })),
}], media)

describe('the real check.sh', () => {
  test('accepts 50 random projects, and agrees on their length', async () => {
    const random = randomNumbers(20261229)
    const projects = Array.from({ length: 50 }, () => randomProject(random, media))
    const used = new Set(projects.flatMap((project) => [...project.clips[0]!.finish,
      ...project.clips[0]!.parts.flatMap((one) => one.effects)]).map((effect) => effect.type))
    expect(used.size).toBe(13)
    const outcomes = await inParallel(projects, (project, i) => check(`random-${i}`, project))
    outcomes.forEach(({ ok, output, script }, i) => {
      expect(ok, `${output}\n${script}`).toBe(true)
      expect(parseProject(projects[i])).toEqual(projects[i])
      const length = clipLength(projects[i]!, projects[i]!.clips[0]!.id)
      expect(Math.abs(reportedLength(output) - length), `${output}\n${script}`).toBeLessThan(0.01)
    })
  }, 60_000)

  test('accepts 100 cuts, times past an hour and every kind of name', async () => {
    const [first, second, long] = media as [Media, Media, Media]
    const many = projectWith([{
      id: 'c', name: 'Many "cuts"\n(', finish: [text('t', 'End', { range: { start: 1, end: 2 } })],
      parts: Array.from({ length: 100 }, (_, i) =>
        ({ ...part(`p${i}`, i / 60, i / 60 + 1), mediaId: (i % 2 ? first : second).id })),
    }], media)
    const late = projectWith([{
      id: 'c', name: 'Late', finish: [], parts: [{ ...part('p', 3903, 3999.5), mediaId: long.id }],
    }], media)
    for (const [name, project, length] of [['many', many, 100], ['late', late, 96.5]] as const) {
      const { ok, output, script } = await check(name, project)
      expect(ok, `${output}\n${script}`).toBe(true)
      expect(reportedLength(output)).toBeCloseTo(length, 1)
    }
  }, 60_000)

  test('accepts a fade over the whole length, however the cuts round', async () => {
    const cases = [[0.3], [0.7], [0.3, 0.7], [0.9, 0.9, 0.9], [0.13]]
    const outcomes = await inParallel(cases, async (factors, i) => {
      let project = projectWith([{
        id: 'c', name: 'C', finish: [], parts: ['a', 'b', 'c'].map((id) => ({
          ...part(id, 1, 1.1, factors.map((factor, n) => ({ id: `${id}${n}`, type: 'slow', factor }))),
          mediaId: media[0]!.id })),
      }], media)
      const length = floorToMillisecond(joinedLength(project, 'c'))
      project = addEffect(project, { clipId: 'c' }, { id: 'f', type: 'fade-out', length })
      return check(`fade-${i}`, project)
    })
    for (const { ok, output, script } of outcomes) expect(ok, `${output}\n${script}`).toBe(true)
  }, 60_000)

  test('accepts the most effects, and we refuse more than it can work out', async () => {
    const deep = await check('deep', crowded(1, MAX_EFFECTS))
    expect(deep.ok, deep.output.slice(0, 500)).toBe(true)
    const wide = await check('wide', crowded(100, 28))
    expect(wide.ok, wide.output.slice(0, 500)).toBe(true)
    expect(() => generateScript(crowded(100, 33), 'c')).toThrow('too many effects')
  }, 60_000)

  test('would refuse what we refuse', async () => {
    const path = join(folder.path, 'emoji.clj')
    const project = projectWith([{
      id: 'c', name: 'C', finish: [text('t', 'GOAL')], parts: [{ ...part('p', 1, 2), mediaId: media[0]!.id }],
    }], media)
    writeFileSync(path, generateScript(project, 'c').replace('GOAL', 'GOAL 🎉'))
    const { ok, output } = await tool('check.sh', [path])
    expect(ok).toBe(false)
    expect(output).toContain('the caption font has no character 🎉')
  })
})

test('we know the same characters as the caption font', async () => {
  const answer = await tool('run-python.sh', [join(import.meta.dirname, 'characters.py'), '--compare'])
  expect(answer.ok, answer.output).toBe(true)
  const ranges = answer.output.trim().split(' ')
    .map((range) => range.split('-').map((code) => Number.parseInt(code, 16)))
  const shown = new Set<number>()
  for (const [first, last] of ranges)
    for (let code = first!; code <= (last ?? first!); code++) shown.add(code)
  const different: string[] = []
  for (let code = 0x20; code < 0x20000; code++) {
    const character = String.fromCodePoint(code)
    if (/[\p{M}\p{C}]/u.test(character)) continue
    if (shown.has(code) !== !missingCharacter(character)) different.push(code.toString(16))
  }
  expect(shown.size).toBeGreaterThan(1000)
  expect(different).toEqual([])
}, 60_000)
