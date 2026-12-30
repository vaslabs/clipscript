import { describe, expect, test } from 'vitest'
import {
  addClip, addEffect, cropAll, addMedia, addPart, changeEffect, duplicateClip, EditError, moveEffect,
  movePart, removeClip, removeEffect, removeMedia, removePart, renameClip, renameProject,
  retimePart, setShape, updateMedia,
} from '../../src/model/edit.ts'
import { History } from '../../src/model/history.ts'
import {
  type Effect, MAX_PARTS, newClip, newEffect, newPart, parseProject, type Project,
} from '../../src/model/project.ts'
import { goal, match, part, projectWith, text, track } from './samples.ts'

const p1 = { clipId: 'goal', partId: 'p1' }
const finish = { clipId: 'goal' }
const words = (project: Project) => project.clips[0]!.parts[0]!.effects[0]! as any
const partIds = (project: Project) => project.clips[0]!.parts.map((p) => p.id)

const edits: [string, (project: Project) => Project][] = [
  ['add a part', (p) => addPart(p, 'goal', newPart('match', 10, 12))],
  ['add a part first', (p) => addPart(p, 'goal', newPart('match', 10, 12), 0)],
  ['remove a part', (p) => removePart(p, 'goal', 'p1')],
  ['move a part', (p) => movePart(p, 'goal', 'p1', 1)],
  ['retime a part', (p) => retimePart(p, 'goal', 'p1', { end: 1874 })],
  ['add an effect to a part', (p) => addEffect(p, p1, newEffect('mute', { span: { start: 0, end: 1 } }))],
  ['add an effect to the finish', (p) => addEffect(p, finish, text('new', 'Hi'), 0)],
  ['change an effect', (p) => changeEffect(p, p1, 't1', { words: 'Better' })],
  ['remove an effect', (p) => removeEffect(p, finish, 'm1')],
  ['move an effect', (p) => moveEffect(p, finish, 'v1', 2)],
  ['add a clip', (p) => addClip(p, newClip('Second'))],
  ['rename a clip', (p) => renameClip(p, 'goal', 'Winner')],
  ['remove a clip', (p) => removeClip(addClip(p, newClip('Second')), 'goal')],
  ['duplicate a clip', (p) => duplicateClip(p, 'goal')],
  ['add media', (p) => addMedia(p, { ...track, id: 'other', name: 'other.wav' })],
  ['remove media', (p) => removeMedia(p, 'badge')],
  ['update media', (p) => updateMedia(p, 'match', { duration: 3000 })],
  ['rename the project', (p) => renameProject(p, 'Final')],
]

test.each(edits)('%s: a new valid project, the old one untouched, and undo', (_, edit) => {
  const before = goal()
  const after = edit(before)
  expect(before).toEqual(goal())
  expect(after).not.toEqual(before)
  expect(parseProject(after)).toEqual(after)
  const history = new History(before)
  history.push(after)
  expect(history.undo()).toEqual(goal())
  expect(history.redo()).toEqual(after)
})

test('an edit sets when the project was changed', () => {
  expect(renameProject(goal(), 'X').updatedAt > goal().updatedAt).toBe(true)
})

describe('parts', () => {
  test('are put, moved and removed where asked', () => {
    const three = addPart(goal(), 'goal', part('p3', 1, 2), 1)
    expect(partIds(three)).toEqual(['p1', 'p3', 'p2'])
    expect(partIds(movePart(three, 'goal', 'p1', 2))).toEqual(['p3', 'p2', 'p1'])
    expect(partIds(movePart(three, 'goal', 'p2', 0))).toEqual(['p2', 'p1', 'p3'])
    expect(partIds(removePart(three, 'goal', 'p3'))).toEqual(['p1', 'p2'])
  })
  test('moving past the ends changes nothing', () => {
    const project = goal()
    expect(movePart(project, 'goal', 'p1', -1)).toBe(project)
    expect(movePart(project, 'goal', 'p2', 5)).toBe(project)
  })
  test('are at most 100', () => {
    const parts = Array.from({ length: MAX_PARTS }, (_, i) => part(`q${i}`, 1, 2))
    const full = projectWith([{ id: 'goal', name: '', parts, finish: [] }])
    expect(() => addPart(full, 'goal', newPart('match', 1, 2)))
      .toThrow('A clip can have at most 100 cuts.')
  })
  test('must end after they start and stay in the recording', () => {
    expect(() => addPart(goal(), 'goal', newPart('match', 5, 5))).toThrow(EditError)
    expect(() => retimePart(goal(), 'goal', 'p1', { end: 1869 }))
      .toThrow('The end must be after the start.')
    expect(() => retimePart(goal(), 'goal', 'p1', { end: 3000 }))
      .toThrow('The recording is only 46:36 long.')
    expect(() => retimePart(goal(), 'goal', 'p1', { start: Number.NaN })).toThrow(EditError)
  })
  test('a player that goes a moment past the end still marks the end', () => {
    const project = retimePart(goal(), 'goal', 'p1', { end: 2796.03 })
    expect(project.clips[0]!.parts[0]!.end).toBe(2796)
  })
  test('times are kept to the millisecond', () => {
    expect(retimePart(goal(), 'goal', 'p1', { start: 1868.0339 }).clips[0]!.parts[0]!.start)
      .toBe(1868.033)
  })
})

describe('text when a cut is trimmed', () => {
  test('what still fits is kept', () => {
    expect(words(retimePart(goal(), 'goal', 'p1', { end: 1874 })).range)
      .toEqual({ start: 1873, end: 1874 })
  })
  test('other effects go with the time they were for, instead of moving to another', () => {
    const effects: Effect[] = [
      { id: 'gone', type: 'mute', range: { start: 5, end: 6 } },
      { id: 'edge', type: 'zoom', amount: 2, position: 'center', range: { start: 4, end: 5 } },
      { id: 'short', type: 'volume', amount: 0, range: { start: 3.8, end: 5.5 } },
      { id: 'whole', type: 'mute' },
    ]
    const project = projectWith([{ id: 'c', name: 'C', parts: [part('p', 0, 6, effects)], finish: [] }])
    expect(retimePart(project, 'c', 'p', { end: 4 }).clips[0]!.parts[0]!.effects).toEqual([
      { ...effects[2], range: { start: 3.8, end: 4 } }, effects[3]])
  })

  test('text that would vanish moves inside at its full length', () => {
    expect(words(retimePart(goal(), 'goal', 'p1', { end: 1872 })).range)
      .toEqual({ start: 1870.5, end: 1872 })
    expect(words(retimePart(goal(), 'goal', 'p1', { start: 1874.4, end: 1880 })).range)
      .toEqual({ start: 1874.4, end: 1875.9 })
  })
  test('never loses its words, even in a tiny cut', () => {
    const project = retimePart(goal(), 'goal', 'p1', { end: 1869.2 })
    expect(words(project)).toMatchObject({ words: 'Skill issue', range: { start: 1869, end: 1869.2 } })
  })
  test('short text that still fits is left alone', () => {
    const short = changeEffect(goal(), p1, 't1', { range: { start: 1870, end: 1870.1 } })
    expect(words(retimePart(short, 'goal', 'p1', { end: 1872 })).range)
      .toEqual({ start: 1870, end: 1870.1 })
  })
  test('the finish follows a clip that gets shorter', () => {
    let project = addEffect(goal(), finish, text('end', 'Bye', { range: { start: 7, end: 9 } }))
    project = removePart(project, 'goal', 'p1')
    expect(project.clips[0]!.finish.at(-1)).toMatchObject({ range: { start: 2, end: 4 } })
    project = retimePart(project, 'goal', 'p2', { end: 1872.2 })
    expect(project.clips[0]!.finish).toContainEqual({ id: 'f1', type: 'fade-out', length: 0.4 })
    expect(parseProject(project)).toEqual(project)
  })
  test('the finish waits while there are no cuts', () => {
    const empty = removePart(removePart(goal(), 'goal', 'p1'), 'goal', 'p2')
    expect(empty.clips[0]!.finish).toEqual(goal().clips[0]!.finish)
    expect(parseProject(empty)).toEqual(empty)
  })
})

describe('effects', () => {
  test('a change that breaks a limit says why', () => {
    expect(() => changeEffect(goal(), { clipId: 'goal', partId: 'p2' }, 's1', { factor: 1 }))
      .toThrow('Slow motion goes from 0.1 to 0.99.')
    expect(() => changeEffect(goal(), p1, 't1', { range: { start: 1, end: 2 } }))
      .toThrow('The time must be inside 31:09 to 31:14.9.')
    expect(() => changeEffect(goal(), finish, 'f1', { length: 60 }))
      .toThrow('The fade can be at most 9.9 s here.')
  })
  test('a change cannot turn it into something else', () => {
    const changed = changeEffect(goal(), p1, 't1', { id: 'x', type: 'mute', words: 'Hi' } as object)
    expect(words(changed)).toMatchObject({ id: 't1', type: 'text', words: 'Hi' })
  })
  test('text can go back to the whole cut', () => {
    expect(words(changeEffect(goal(), p1, 't1', { range: undefined }))).not.toHaveProperty('range')
  })
  test('need a file that exists', () => {
    expect(() => addEffect(goal(), finish, { id: 'x', type: 'music', mediaId: 'gone', volume: 1 }))
      .toThrow(EditError)
  })
  test('slowing a cut makes room at the finish', () => {
    const slower = changeEffect(goal(), { clipId: 'goal', partId: 'p2' }, 's1', { factor: 0.1 })
    expect(changeEffect(slower, finish, 'f1', { length: 20 }).clips[0]!.finish[2])
      .toMatchObject({ length: 20 })
  })
})

describe('clips', () => {
  test('two may have the same name', () => {
    expect(addClip(goal(), newClip('Goal')).clips.map((c) => c.name)).toEqual(['Goal', 'Goal'])
  })
  test('a copy comes right after, with its own ids', () => {
    const project = duplicateClip(addClip(goal(), newClip('Last')), 'goal')
    expect(project.clips.map((c) => c.name)).toEqual(['Goal', 'Goal copy', 'Last'])
    const ids = (index: number) => {
      const clip = project.clips[index]!
      return [clip.id, ...clip.finish.map((e) => e.id),
        ...clip.parts.flatMap((p) => [p.id, ...p.effects.map((e) => e.id)])]
    }
    expect(ids(0).filter((id) => ids(1).includes(id))).toEqual([])
  })
  test('the last one stays, and names are not empty', () => {
    expect(() => removeClip(goal(), 'goal')).toThrow('A project needs at least one clip.')
    expect(() => renameClip(goal(), 'goal', '  ')).toThrow('Give the clip a name.')
  })
})

describe('media', () => {
  test('the same file again is no change', () => {
    const project = goal()
    expect(addMedia(project, { ...match, id: 'again' })).toBe(project)
  })
  test('another file with a taken name has to be renamed', () => {
    expect(() => addMedia(goal(), { ...match, id: 'again', size: 1 }))
      .toThrow('There is already a file called match.mkv. Rename the new one, then add it again.')
    // The same letters stored differently, as macOS does, or in another case.
    const accent = addMedia(goal(), { ...track, id: 'e1', name: 'caf\u00e9.wav' })
    expect(() => addMedia(accent, { ...track, id: 'e2', size: 9, name: 'Cafe\u0301.wav' })).toThrow(EditError)
  })
  test('names a script or a zip cannot hold are refused', () => {
    for (const name of ['a/b.wav', 'a\\b.wav', 'a\nb.wav', '..', '', 'READ-ME.md'])
      expect(() => addMedia(goal(), { ...track, id: 'n', name }), name).toThrow(EditError)
    for (const name of ['my match (1).wav', 'it\'s "it".wav', 'a;b.wav', 'Τραγούδι 🎵.wav'])
      expect(addMedia(goal(), { ...track, id: 'n', name }).media.at(-1)!.name).toBe(name)
  })
  test('in use can not be removed', () => {
    expect(() => removeMedia(goal(), 'match')).toThrow('match.mkv is used in Goal. Remove it there first.')
    expect(() => removeMedia(goal(), 'track')).toThrow(EditError)
  })
  test('can be replaced, unless cuts would fall outside', () => {
    expect(updateMedia(goal(), 'match', { name: 'moved.mkv', size: 1 }).media[0])
      .toMatchObject({ id: 'match', name: 'moved.mkv', size: 1 })
    expect(() => updateMedia(goal(), 'match', { duration: 60 })).toThrow(EditError)
    expect(() => updateMedia(goal(), 'match', { name: 'track.wav' })).toThrow(EditError)
  })
})

test('unknown ids are mistakes', () => {
  expect(() => removePart(goal(), 'nope', 'p1')).toThrow(EditError)
  expect(() => removePart(goal(), 'goal', 'nope')).toThrow(EditError)
  expect(() => removeEffect(goal(), p1, 'nope')).toThrow(EditError)
})

const steps = (project: Project) => project.clips[0]!.parts.map((one) =>
  one.effects.map((effect) => effect.type === 'vertical' ? `vertical ${effect.fit}` : effect.type))
const vertical = (id: string, fit: string) => ({ id, type: 'vertical', fit }) as Effect
const clipWith = (...lists: Effect[][]) => projectWith([{
  id: 'goal', name: 'Goal', finish: [], parts: lists.map((list, i) => part(`q${i}`, 1, 5, list)),
}])

test('every cut gets the same crop, in place of its own and before what comes later', () => {
  const part1 = { left: 0.1, top: 0, width: 0.5, height: 1 }
  const crop = (id: string, left: number): Effect => ({ id, type: 'crop', ...part1, left })
  const zoom: Effect = { id: 'z', type: 'zoom', amount: 2, position: 'center' }
  const project = projectWith([{ id: 'c', name: 'C', finish: [], parts: [part('p', 1, 5, [crop('a', 0.1)]),
    part('q', 1, 5, [{ id: 's', type: 'slow', factor: 0.5 }, zoom, text('t', 'Hi')]),
    part('r', 1, 5, [crop('b', 0.3), crop('d', 0.4)])] }])
  const next = cropAll(project, 'c', part1)
  const lists = next.clips[0]!.parts.map(({ effects }) => effects)
  expect(lists.map((all) => all.map(({ type }) => type))).toEqual([['crop'], ['slow', 'crop', 'zoom', 'text'], ['crop']])
  for (const all of lists) expect(all.find(({ type }) => type === 'crop')).toMatchObject(part1)
  expect(parseProject(next)).toEqual(next)
  expect(cropAll(next, 'c', part1)).toBe(next)
})

test('a crop is kept as the script has it', () => {
  const project = addEffect(goal(), p1, newEffect('crop', { span: { start: 0, end: 1 } }))
  const { id } = project.clips[0]!.parts[0]!.effects.at(-1)!
  const next = changeEffect(project, p1, id, { left: 1 / 3, width: 2 / 3 })
  expect(next.clips[0]!.parts[0]!.effects.at(-1)).toEqual({ id, type: 'crop', left: 0.333333, top: 0, width: 0.666667, height: 1 })
  expect(() => changeEffect(project, p1, id, { width: 1.2 })).toThrow(EditError)
})

describe('the shape of a clip', () => {
  const slow: Effect = { id: 's', type: 'slow', factor: 0.5 }
  const mute: Effect = { id: 'm', type: 'mute' }

  test('goes into every cut, before its first text', () => {
    const project = setShape(clipWith([slow, text('t', 'A'), mute, text('u', 'B')], [{ ...mute, id: 'n' }], []),
      'goal', 'blur')
    expect(steps(project)).toEqual([['slow', 'vertical blur', 'text', 'mute', 'text'],
      ['mute', 'vertical blur'], ['vertical blur']])
    expect(parseProject(project)).toEqual(project)
  })
  test('also goes before a logo and other steps that it would change', () => {
    const logo: Effect = { id: 'l', type: 'logo', mediaId: 'badge', size: 0.1, position: 'top' }
    expect(steps(setShape(clipWith([slow, logo, text('t', 'A')]), 'goal', 'blur')))
      .toEqual([['slow', 'vertical blur', 'logo', 'text']])
  })
  test('has nowhere to go without cuts', () => {
    const empty = clipWith()
    expect(setShape(empty, 'goal', 'blur')).toBe(empty)
  })
  test('one that is there keeps its place and id, unless it comes after text', () => {
    const project = setShape(clipWith([vertical('v', 'left'), slow, text('t', 'A')],
      [text('u', 'B'), vertical('w', 'left'), mute]), 'goal', 'right')
    expect(steps(project)).toEqual([['vertical right', 'slow', 'text'], ['vertical right', 'text', 'mute']])
    expect(project.clips[0]!.parts.map((one) => one.effects[0]!.id)).toEqual(['v', 'w'])
  })
  test('a cut ends up with only one', () => {
    expect(steps(setShape(clipWith([vertical('v', 'left'), mute, vertical('w', 'blur')]), 'goal', 'top')))
      .toEqual([['vertical top', 'mute']])
  })
  test('the original shape removes it everywhere', () => {
    const wide = setShape(clipWith([vertical('v', 'left'), slow], [vertical('w', 'blur')]), 'goal', null)
    expect(steps(wide)).toEqual([['slow'], []])
  })
  test('replaces one for the whole clip, which would shrink the text in cuts', () => {
    for (const fit of ['blur', null] as const) {
      const project = setShape(goal(), 'goal', fit)
      expect(project.clips[0]!.finish.map((effect) => effect.type)).toEqual(['music', 'fade-out'])
    }
  })
  test('the same shape again is no change, and one undo brings the old one back', () => {
    const before = clipWith([slow], [mute])
    const history = new History(before)
    history.push(setShape(before, 'goal', 'blur'))
    expect(setShape(history.present, 'goal', 'blur')).toBe(history.present)
    expect(history.undo()).toBe(before)
    expect(setShape(before, 'goal', null)).toBe(before)
  })
  test('a new cut copies it from the last cut, wherever it is put', () => {
    const project = clipWith([vertical('v', 'left')], [vertical('w', 'right')])
    const next = addPart(project, 'goal', newPart('match', 1, 2), 0)
    expect(steps(next)[0]).toEqual(['vertical right'])
    expect(parseProject(next)).toEqual(next)
    const own = addPart(project, 'goal', part('own', 1, 2, [vertical('x', 'top')]))
    expect(steps(own)[2]).toEqual(['vertical top'])
    expect(steps(addPart(clipWith([slow]), 'goal', newPart('match', 1, 2)))[1]).toEqual([])
  })
})
