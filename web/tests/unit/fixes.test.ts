/** One test for each mistake found in review. */
import { describe, expect, test } from 'vitest'
import {
  addEffect, addMedia, addPart, changeEffect, EditError, renameClip, renameProject, retimePart,
  updateMedia,
} from '../../src/model/edit.ts'
import {
  type Clip, type Effect, MAX_EFFECTS, type Media, newPart, parseProject, ProjectError,
} from '../../src/model/project.ts'
import {
  clipLength, floorToMillisecond, frameTime, joinedLength, tidyNumber,
} from '../../src/model/time.ts'
import { goal, match, part, projectWith, text, track } from './samples.ts'

const mutes = (count: number): Effect[] =>
  Array.from({ length: count }, (_, i) => ({ id: `e${i}`, type: 'mute' }))
const one = (clip: Partial<Clip>, media?: Media[]) =>
  projectWith([{ id: 'c', name: 'C', parts: [], finish: [], ...clip }], media)

const slowed = (id: string, ...factors: number[]) => part(id, 1, 1.1,
  factors.map((factor, i): Effect => ({ id: `${id}s${i}`, type: 'slow', factor })))

describe('lengths are rounded as Python does', () => {
  test('after every slow and for every cut, then added up', () => {
    const three = one({ parts: ['x', 'y', 'z'].map((id) => slowed(id, 0.3)) })
    expect(joinedLength(three, 'c')).toBe(0.999999)
    // round(round(0.1 / 0.7, 6) / 0.3, 6)
    expect(clipLength(one({ parts: [slowed('a', 0.7, 0.3)] }), 'c')).toBe(0.476190)
  })
  test('halves go to the even digit', () => {
    expect([0.0078125, 0.0234375, 2.5, 1.0000004].map(tidyNumber))
      .toEqual([0.007812, 0.023438, 2.5, 1])
  })
  test('so a fade never gets longer than the clip', () => {
    let project = one({ parts: ['x', 'y', 'z'].map((id) => slowed(id, 0.3)) })
    expect(() => addEffect(project, { clipId: 'c' }, { id: 'f', type: 'fade-out', length: 1 }))
      .toThrow('0.999')
    project = addEffect(project, { clipId: 'c' }, { id: 'f', type: 'fade-out', length: 0.999 })
    expect(parseProject(project)).toEqual(project)
  })
})

describe('media facts', () => {
  test.each<[string, object]>([
    ['duration', { duration: Infinity }], ['duration', { duration: Number.NaN }],
    ['duration', { duration: -1 }], ['size', { size: -1 }], ['size', { size: Number.NaN }],
    ['width', { width: 0 }], ['height', { height: Number.NaN }], ['fps', { fps: [60, 0] }],
    ['fps', { fps: [29.97, 1] }], ['date', { lastModified: Number.NaN }],
  ])('a bad %s is refused, so a project can always be opened again: %j', (_, facts) => {
    expect(() => addMedia(goal(), { ...track, id: 'n', name: 'n.wav', ...facts })).toThrow(EditError)
    expect(() => updateMedia(goal(), 'match', facts)).toThrow(EditError)
    const project = goal()
    Object.assign(project.media[2]!, facts)
    expect(() => parseProject(project)).toThrow(ProjectError)
  })
  test('names with characters that a script would change are refused', () => {
    for (const odd of ['\u0085', '\u009f', '\u2028', '\u2029', '\ud800', '\t'])
      expect(() => addMedia(goal(), { ...track, id: 'n', name: `a${odd}b.wav` })).toThrow(EditError)
    expect(addMedia(goal(), { ...track, id: 'n', name: '🎵.wav' }).media).toHaveLength(4)
  })
})

describe('a cut needs two frames', () => {
  const recording = { ...match, duration: 12 }
  const short = one({}, [recording])
  test('that start inside it', () => {
    for (const [start, end] of [
      [11.984, 12], [11.983, 12], [1.001, 1.01], [1, 1.017], [1 / 60, 2 / 60]])
      expect(() => addPart(short, 'c', newPart('match', start!, end!)))
        .toThrow('A cut needs at least two frames.')
    for (const [start, end] of [[11.966, 12], [1, 1.018], [1 / 60, 3 / 60]])
      expect(addPart(short, 'c', newPart('match', start!, end!)).clips[0]!.parts).toHaveLength(1)
  })
  test.each<[string, [number, number], [number, number]]>([
    ['one frame', [1, 1.01], [1, 1.033]],
    ['no frame', [1.001, 1.01], [1.001, 1.05]],
    ['one frame at the very end', [11.983, 12], [11.966, 12]],
    ['no frame at the very end', [11.99, 12], [11.966, 12]],
    ['one frame if times are whole milliseconds, as in .mkv', [1, 1.017], [1, 1.033]],
    ['two frames, as it is', [1, 1.018], [1, 1.018]],
  ])('a saved project with a shorter cut still opens: %s', (_, [start, end], [first, last]) => {
    const words = text('t', 'Hi', { range: { start, end } })
    const saved = one({ parts: [part('p', start, end, [words])] }, [recording])
    const opened = parseProject(saved)
    expect(opened).toEqual(one({ parts: [part('p', first, last, [words])] }, [recording]))
    expect(parseProject(opened)).toEqual(opened)
  })
  test('also where the last frame starts too close to the end to count', () => {
    const ending = { ...match, duration: 12.017 }
    const opened = parseProject(one({ parts: [part('p', 12, 12.017)] }, [ending]))
    expect(opened.clips[0]!.parts[0]).toMatchObject({ start: 11.983, end: 12.017 })
  })
  test.each<[number, number]>([[60, 1], [60_000, 1001], [30, 1], [30_000, 1001]])(
    'the shortest cut by keyboard at %d/%d: I, two steps, O', (...fps) => {
      const start = (frame: number) => floorToMillisecond(frameTime(frame, fps))
      const project = one({}, [{ ...match, fps }])
      for (let n = 0; n < 5000; n++) {
        const cut = (steps: number) => () => addPart(project, 'c', newPart('match', start(n), start(n + steps)))
        expect(cut(2), `${n}`).not.toThrow()
        // O leaves out the frame on screen, so this is one frame.
        expect(cut(1), `${n}`).toThrow('at least two frames')
      }
    })
  test.each<[string, object, [number, number], object, [number, number]]>([
    ['the frame rate', { fps: undefined }, [1, 1.01], { fps: [60, 1] }, [1, 1.033]],
    ['a shorter length', { duration: 12.04 }, [11.975, 12.04], { duration: 12 }, [11.966, 12]],
    ['a length before the cut', { duration: 12.04 }, [12.005, 12.04], { duration: 12 }, [11.966, 12]],
  ])('learning %s lengthens a cut instead of refusing the file', (_, old, [start, end], facts, [first, last]) => {
    const words = text('t', 'Hi', { range: { start, end } })
    const project = one({ parts: [part('p', start, end, [words])] }, [{ ...recording, ...old }])
    const learnt = updateMedia(project, 'match', facts)
    expect(learnt.clips[0]!.parts[0]).toMatchObject({ start: first, end: last, effects: [{ words: 'Hi' }] })
    expect(parseProject(learnt)).toEqual(learnt)
  })
  test('but not if the recording has no room, or the times are wrong', () => {
    for (const [start, end, duration, problem] of [
      [0, 0.016, 0.016, 'at least two frames'], [5, 5, 12, 'after the start'],
      [12.5, 12.51, 12, 'only 00:12 long'],
    ] as const) {
      const saved = one({ parts: [part('p', start, end)] }, [{ ...match, duration }])
      expect(() => parseProject(saved)).toThrow(problem)
    }
  })
  test('unless the frame rate is not known yet', () => {
    const { fps: _, ...unknown } = match
    expect(addPart(one({}, [unknown]), 'c', newPart('match', 1.001, 1.01)).clips[0]!.parts)
      .toHaveLength(1)
  })
})

describe('a recording that turns out a little shorter', () => {
  const cut = one({ parts: [part('p', 5, 10, [text('t', 'Hi', { range: { start: 9, end: 10 } })])],
    finish: [{ id: 'f', type: 'fade-out', length: 5 }] })
  test('shortens the cut and what is in it', () => {
    const project = updateMedia(cut, 'match', { duration: 9.98 })
    expect(project.clips[0]!.parts[0]).toMatchObject({ end: 9.98, effects: [{ range: { end: 9.98 } }] })
    expect(project.clips[0]!.finish[0]).toMatchObject({ length: 4.98 })
    expect(parseProject(project)).toEqual(project)
  })
  test('but not by much', () => {
    expect(() => updateMedia(cut, 'match', { duration: 9.9 })).toThrow(EditError)
  })
})

describe('at most 200 effects in one list', () => {
  test('when editing', () => {
    const full = one({ parts: [part('p', 1, 2, mutes(MAX_EFFECTS))] })
    expect(MAX_EFFECTS).toBe(200)
    expect(parseProject(full)).toEqual(full)
    expect(() => addEffect(full, { clipId: 'c', partId: 'p' }, { id: 'x', type: 'mute' }))
      .toThrow('at most 200 effects')
  })
  test('when opening, without freezing', () => {
    const started = performance.now()
    for (const effects of [201, 150_000]) {
      expect(() => parseProject(one({ finish: mutes(effects) }))).toThrow('at most 200 effects')
      expect(() => parseProject(one({ parts: [part('p', 1, 2, mutes(effects))] })))
        .toThrow('at most 200 effects')
    }
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

test('a change to the same value is no change, so undo has no empty step', () => {
  const project = goal()
  const finish = { clipId: 'goal' }
  expect(changeEffect(project, finish, 'f1', { length: 1 })).toBe(project)
  expect(changeEffect(project, finish, 'f1', { length: 1.0004 })).toBe(project)
  expect(changeEffect(project, { clipId: 'goal', partId: 'p1' }, 't1',
    { words: 'Skill issue', range: { end: 1874.5, start: 1873 } })).toBe(project)
  expect(renameClip(project, 'goal', ' Goal ')).toBe(project)
  expect(renameProject(project, 'Sunday match')).toBe(project)
  expect(retimePart(project, 'goal', 'p1', { start: 1869 })).toBe(project)
  expect(updateMedia(project, 'match', { duration: 2796, fps: [60, 1] })).toBe(project)
})
