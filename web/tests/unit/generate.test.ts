import { makeRuler, setRuler } from '../../src/render/rulers.ts'
import { expect, test } from 'vitest'
import type { Effect, Project } from '../../src/model/project.ts'
import { effectTrouble, generateScript, ScriptProblem } from '../../src/script/generate.ts'
import { whyNoScript } from '../../src/script/why.ts'
import { goal, match, mine, part, projectWith, text, track } from './samples.ts'

test('the example in the plan, exactly', () => {
  expect(generateScript(goal(), 'goal')).toBe(`; Goal, made with Clipscript Studio
(def rec-1 (video "match.mkv"))

(-> (join
      (-> rec-1
          (cut [31:09 31:14.9])
          (text "Skill issue" [31:13 31:14.5] :bounce :big "#ffd400"))
      (-> rec-1
          (cut [31:12 31:14])
          (slow 0.5)
          (zoom 2 :right)))
    (vertical :blur)
    (music "track.wav" 0.5)
    (fade-out 1s))
`)
})

/** The lines for one cut with these effects, without the cut itself. */
function steps(...effects: Effect[]): string[] {
  const script = generateScript(projectWith([{
    id: 'c', name: 'C', parts: [part('p', 1, 5, effects)], finish: [],
  }]), 'c')
  return script.slice(script.indexOf('05])') + 4, script.lastIndexOf('))')).trim()
    .split('\n').map((line) => line.trim())
}

test('a clip with one cut and no finish still joins', () => {
  const project = projectWith([{ id: 'c', name: 'C', parts: [part('p', 1, 5)], finish: [] }])
  expect(generateScript(project, 'c')).toBe(`; C, made with Clipscript Studio
(def rec-1 (video "match.mkv"))

(join
  (-> rec-1
      (cut [00:01 00:05])))
`)
})

test('defaults are left out', () => {
  expect(steps(
    { id: 'a', type: 'zoom', amount: 2, position: 'center' },
    { id: 'b', type: 'vertical', fit: 'center' }, text('c', 'Hi'),
    { id: 'd', type: 'music', mediaId: 'track', volume: 0.5 }, { id: 'e', type: 'mute' },
    { id: 'f', type: 'denoise', mode: 'gentle' }, { id: 'g', type: 'fade-out', length: 1 },
    { id: 'h', type: 'black-and-white' },
    { id: 'i', type: 'logo', mediaId: 'badge', size: 0.15, position: 'top-right' },
    { id: 'j', type: 'shake', range: { start: 1, end: 2 }, strength: 0.03 },
    { id: 'k', type: 'vhs', strength: 0.5 }, { id: 'l', type: 'volume', amount: 2 },
    text('m', 'Hi', { color: '#FFF' }),
  )).toEqual(['(zoom 2)', '(vertical)', '(text "Hi")', '(music "track.wav" 0.5)', '(mute)',
    '(denoise)', '(fade-out 1s)', '(black-and-white)', '(logo "badge.png")',
    '(shake [00:01 00:02])', '(vhs)', '(volume 2)', '(text "Hi")'])
})

test('everything else is written', () => {
  expect(steps(
    { id: 'a', type: 'zoom', amount: 1.25, position: 'top-left', range: { start: 1, end: 2 } },
    { id: 'b', type: 'vertical', fit: 'left' },
    text('c', 'Hi', { position: 'top', animation: 'none', size: 'small', color: '#00FF00' }),
    { id: 'f', type: 'denoise', mode: 'voice' }, { id: 'g', type: 'fade-out', length: 0.5 },
    { id: 'i', type: 'logo', mediaId: 'badge', size: 0.2, position: 'center' },
    { id: 'j', type: 'shake', range: { start: 1, end: 2 }, strength: 0.1 },
    { id: 'k', type: 'vhs', strength: 0 },
    { id: 'l', type: 'vhs', strength: 0.5, range: { start: 1, end: 2 } },
    { id: 'm', type: 'vhs', strength: 0.7, range: { start: 1, end: 2 } },
    { id: 'n', type: 'black-and-white', range: { start: 1, end: 2 } },
    { id: 'o', type: 'mute', range: { start: 1, end: 2 } },
    { id: 'p', type: 'volume', amount: 2, range: { start: 1, end: 2 } },
    { id: 'q', type: 'crop', left: 0.25, top: 0.1, width: 1 / 3, height: 0.8 },
  )).toEqual(['(zoom 1.25 :top-left [00:01 00:02])', '(vertical :left)', '(text "Hi" :top :none :small "#00ff00")',
    '(denoise :voice)', '(fade-out 0.5s)', '(logo "badge.png" 0.2 :center)',
    '(shake [00:01 00:02] 0.1)', '(vhs 0)', '(vhs [00:01 00:02])', '(vhs 0.7 [00:01 00:02])',
    '(black-and-white [00:01 00:02])', '(mute [00:01 00:02])', '(volume 2 [00:01 00:02])',
    '(crop 0.25 0.1 0.333333 0.8)'])
})

test('numbers have no exponents', () => {
  expect(steps({ id: 'a', type: 'music', mediaId: 'track', volume: 1e-7 }))
    .toEqual(['(music "track.wav" 0)'])
  expect(steps({ id: 'a', type: 'vhs', strength: 0.1 + 0.2 })).toEqual(['(vhs 0.3)'])
  expect(steps({ id: 'a', type: 'vhs', strength: 0.000002 })).toEqual(['(vhs 0.000002)'])
})

test('words are escaped, and stay on one line', () => {
  expect(steps(text('a', 'say "hi" \\ bye ; not a comment )')))
    .toEqual([String.raw`(text "say \"hi\" \\ bye ; not a comment )")`])
  expect(steps(text('a', ' one\r\ntwo\nthree\tfour\u2028five '))).toEqual(['(text "one two three four five")'])
})

test('text without words is left out: there is nothing to show yet', () => {
  expect(steps(text('a', ' \n '), { id: 'b', type: 'mute' })).toEqual(['(mute)'])
})

test('clip and file names cannot break out', () => {
  const project = projectWith([{
    id: 'c', name: 'A\n(video "x")\r;"', parts: [part('p', 1, 5)], finish: [],
  }], [{ ...match, name: 'my "best"; (1) \\ é.mkv' }])
  expect(generateScript(project, 'c').split('\n').slice(0, 3)).toEqual([
    '; A (video "x") ;", made with Clipscript Studio',
    String.raw`(def rec-1 (video "my \"best\"; (1) \\ é.mkv"))`, ''])
})

test('recordings are numbered by first use, and only used ones are named', () => {
  const project = projectWith([{
    id: 'c', name: 'C', finish: [],
    parts: [{ ...part('p', 1, 2), mediaId: 'b' }, part('q', 1, 2), { ...part('r', 3, 4), mediaId: 'b' }],
  }], [match, { ...match, id: 'b', name: 'b.mkv' }, { ...match, id: 'c2', name: 'unused.mkv' }, track])
  const script = generateScript(project, 'c')
  expect(script).toContain('(def rec-1 (video "b.mkv"))\n(def rec-2 (video "match.mkv"))\n\n')
  expect(script).not.toContain('unused')
  expect(script.match(/-> rec-\d/g)).toEqual(['-> rec-1', '-> rec-2', '-> rec-1'])
})

function problem(project: Project): string {
  try {
    generateScript(project, project.clips[0]!.id)
  } catch (error) {
    expect(error).toBeInstanceOf(ScriptProblem)
    return (error as Error).message
  }
  throw new Error('a script was made')
}

test('no script is made that the command line would refuse', () => {
  expect(problem(projectWith([{ id: 'c', name: 'Empty', parts: [], finish: [] }])))
    .toBe('Empty has no cuts yet, so there is no script to make.')
  const emoji = goal()
  emoji.clips[0]!.finish.push(text('x', 'GOAL 🎉'))
  expect(problem(emoji)).toBe('the caption font has no character 🎉')
  const ancient = goal()
  ancient.clips[0]!.finish.push(text('x', 'τᾶν'))
  expect(problem(ancient)).toBe('the caption font has no character ᾶ')
})

test('a font of their own is named by its file, before the color', () => {
  const project = projectWith([{ id: 'c', name: 'C', finish: [], parts: [part('p', 1, 3, [
    text('t', 'Hi', { font: 'mine', color: '#ffd400' })])] }], [match, mine])
  expect(generateScript(project, 'c')).toContain('(text "Hi" "Το \\"δικό\\" μου.ttf" "#ffd400")')
  setRuler('mine', makeRuler(mine.name, new Set([72]), () => ({ width: 1, up: 1, down: 0 })))
  const other = structuredClone(project)
  expect(() => generateScript(other, 'c')).toThrow(`the font ${mine.name} has no character i`)
})

test('a font is an option, and its own characters count', () => {
  expect(steps(text('t', 'Hi', { font: 'comic', size: 'big', color: '#ffd400' })))
    .toEqual(['(text "Hi" :big :comic "#ffd400")'])
  // Nothing is known yet about a font that isn't loaded.
  expect(troubleWith(text('t', 'Hi 🎉', { font: 'retro' }))).toBeNull()
  setRuler('retro', makeRuler('Retro', new Set([72, 105]), (word) => ({ width: word.length, up: 1, down: 0 })))
  expect(troubleWith(text('t', 'Hi', { font: 'retro' }))).toBeNull()
  expect(troubleWith(text('t', 'Hi 🎉', { font: 'retro' }))).toBe('The font Retro has no character 🎉.')
  expect(troubleWith(text('t', 'Hi '.repeat(30000), { font: 'retro' }))).toBe('The caption is too long to fit in the frame.')
})

test('Greek can be used, but not with ancient accents', () => {
  expect(steps(text('x', 'Γκολ, Γιάννη!'))).toEqual(['(text "Γκολ, Γιάννη!")'])
  for (const words of ['\u1f00', '\u03b1\u0313'])
    expect(troubleWith(text('t', words))).toBe('The caption font has no character \u1f00.')
  expect(troubleWith(text('t', '\u1f71'))).toBeNull()
})

function problemOf(project: Project): ScriptProblem | null {
  try { generateScript(project, 'c') } catch (error) { return error as ScriptProblem }
  return null
}

test('a caption that cannot be shown says which effect it is', () => {
  const inCut = projectWith([{ id: 'c', name: 'C', finish: [], parts: [
    part('p', 1, 5), part('q', 1, 5, [text('ok', 'Hi'), text('bad', 'Goal 🎉')])] }])
  expect(problemOf(inCut)?.at).toEqual({ partId: 'q', effectId: 'bad' })
  const whole = projectWith([{ id: 'c', name: 'C', finish: [text('bad', 'Goal 🎉')],
    parts: [part('p', 1, 5)] }])
  expect(problemOf(whole)?.at).toEqual({ effectId: 'bad' })
  const empty = projectWith([{ id: 'c', name: 'C', finish: [], parts: [] }])
  expect(problemOf(empty)?.at).toBeUndefined()
})

/** What is wrong with the caption `t` in a cut with these effects. */
const troubleWith = (...effects: Effect[]) => effectTrouble(projectWith([{ id: 'c', name: 'C',
  parts: [part('p', 1, 5, effects)], finish: [] }]), { clipId: 'c', partId: 'p' }, 't')

const crop = (id: string, width: number, height: number): Effect =>
  ({ id, type: 'crop', left: 0, top: 0, width, height })

test('a crop that leaves too little is refused, and one before a text makes less room for it', () => {
  const small = projectWith([{ id: 'c', name: 'C', finish: [], parts: [
    part('p', 1, 5, [crop('a', 0.25, 0.25), crop('b', 0.1, 1)])] }])
  expect(problemOf(small)?.message).toBe('only 48×270 pixels are left, and it has to be at least 64×64')
  expect(problemOf(small)?.at).toEqual({ partId: 'p', effectId: 'b' })
  expect(whyNoScript(small.clips[0]!, problemOf(small)!)).toMatch(/^The crop in cut 1: only 48×270 pixels/)
  expect(effectTrouble(small, { clipId: 'c', partId: 'p' }, 'a')).toBeNull()
  expect(effectTrouble(small, { clipId: 'c', partId: 'p' }, 'b')).toMatch(/^Only 48×270 .+64×64\.$/)
  const wide = text('t', 'W'.repeat(150))
  expect(troubleWith(crop('a', 0.1, 0.2), wide)).toBe('The caption is too long to fit in the frame.')
  expect(troubleWith(wide, crop('a', 0.1, 0.2))).toBeNull()
})

test('one caption can be checked in its place, where the shape matters', () => {
  const tall: Effect = { id: 'v', type: 'vertical', fit: 'center' }
  const wide = text('t', 'W'.repeat(150))
  expect(troubleWith(wide)).toBeNull()
  expect(troubleWith(tall, wide)).toBe('The caption is too long to fit in the frame.')
  expect(troubleWith(wide, tall)).toBeNull()
  expect(troubleWith(tall, text('t', 'Hi'))).toBeNull()
  expect(troubleWith(text('t', 'Hi 🎉'))).toBe('The caption font has no character 🎉.')
})
