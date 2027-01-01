import { expect, test } from 'vitest'
import { setNote } from '../../src/model/edit.ts'
import type { Media } from '../../src/model/project.ts'
import { generateScript, scriptPieces } from '../../src/script/generate.ts'
import { promptFor } from '../../src/script/prompt.ts'
import { goal, match, part, projectWith, text } from './samples.ts'

test('the whole prompt', () => {
  const project = setNote(goal(), 'goal', 'p2', 'slow motion with text "Shoots at goal"\nand a shake')
  expect(promptFor(project, 'goal')).toBe(`Write a Clipscript script (.clj) that makes a video from "match.mkv".

Use the Clipscript video-editing skill if you have it. Otherwise, get Clipscript from https://github.com/vaslabs/clipscript and read its skill first. The recording should be in the folder you work in. If it isn't there, ask me where it is.

Join these cuts in this order. Their times are the recording's, written as scripts write them. Look at the recording in each cut before you place a zoom or a text.

1. Scene of interest cut between [31:09 31:14.9]: no changes of its own
   Already set, keep: (text "Skill issue" [31:13 31:14.5] :bounce :big "#ffd400")
2. Scene of interest cut between [31:12 31:14]: slow motion with text "Shoots at goal"
   and a shake
   Already set, keep: (slow 0.5) (zoom 2 :right)

For the whole video, after joining, already set, keep: (vertical :blur) (music "track.wav" 0.5) (fade-out 1s)
Times in these steps count from the start of the joined video. Move them if your changes make it longer or shorter.
`)
})

test('a blank note is no note, and nothing is said about steps that are not there', () => {
  const clip = { id: 'c', name: 'C', parts: [part('p', 1, 5)], finish: [] }
  const prompt = promptFor(setNote(projectWith([clip]), 'c', 'p', '  '), 'c')!
  expect(prompt).toContain('\n1. Scene of interest cut between [00:01 00:05]: no changes\n')
  expect(prompt).not.toContain('Already set')
  expect(prompt).not.toContain('For the whole video')
})

test('without cuts there is no prompt', () => {
  expect(promptFor(projectWith([{ id: 'c', name: 'C', parts: [], finish: [] }]), 'c')).toBeNull()
})

test('a text that the script refuses is named, with the reason', () => {
  const project = projectWith([{
    id: 'c', name: 'C', parts: [part('p', 1, 5, [text('t', '日本')])], finish: [],
  }])
  expect(() => generateScript(project, 'c')).toThrow()
  expect(promptFor(project, 'c'))
    .toContain('a text that needs a change, "日本": the caption font has no character')
})

test('with two recordings, each cut names its own', () => {
  const second: Media = { ...match, id: 'second', name: 'second.mkv' }
  const project = projectWith([{
    id: 'c', name: 'C', parts: [part('p', 1, 5), { ...part('q', 2, 3), mediaId: 'second' }], finish: [],
  }], [match, second])
  const prompt = promptFor(project, 'c')!
  expect(prompt.split('\n')[0]).toMatch(/ from "match\.mkv" and "second\.mkv"\.$/)
  expect(prompt).toContain('1. Scene of interest cut between [00:01 00:05] of "match.mkv": no changes')
  expect(prompt).toContain('2. Scene of interest cut between [00:02 00:03] of "second.mkv": no changes')
})

test('times and steps are those of the script', () => {
  const script = generateScript(goal(), 'goal')
  const { cuts, finish } = scriptPieces(goal(), 'goal')
  expect(cuts.map((one) => one.steps.length)).toEqual([1, 2])
  expect(finish).toHaveLength(3)
  for (const { times, steps } of cuts) {
    expect(script).toContain(`(cut ${times})`)
    for (const step of steps) expect(script).toContain(step)
  }
  for (const step of finish) expect(script).toContain(step)
})
