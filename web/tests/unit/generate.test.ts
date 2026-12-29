import { expect, test } from 'vitest'
import type { Effect, Project } from '../../src/model/project.ts'
import { generateScript, ScriptProblem } from '../../src/script/generate.ts'
import { goal, match, part, projectWith, text, track } from './samples.ts'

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
    { id: 'a', type: 'zoom', amount: 1.25, position: 'top-left' },
    { id: 'b', type: 'vertical', fit: 'left' },
    text('c', 'Hi', { position: 'top', animation: 'none', size: 'small', color: '#00FF00' }),
    { id: 'f', type: 'denoise', mode: 'voice' }, { id: 'g', type: 'fade-out', length: 0.5 },
    { id: 'i', type: 'logo', mediaId: 'badge', size: 0.2, position: 'center' },
    { id: 'j', type: 'shake', range: { start: 1, end: 2 }, strength: 0.1 },
    { id: 'k', type: 'vhs', strength: 0 },
  )).toEqual(['(zoom 1.25 :top-left)', '(vertical :left)', '(text "Hi" :top :none :small "#00ff00")',
    '(denoise :voice)', '(fade-out 0.5s)', '(logo "badge.png" 0.2 :center)',
    '(shake [00:01 00:02] 0.1)', '(vhs 0)'])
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
  const greek = goal()
  greek.clips[0]!.finish.push(text('x', 'Γκολ'))
  expect(problem(greek)).toBe('the caption font has no character Γ')
})
