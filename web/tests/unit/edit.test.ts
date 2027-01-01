import { describe, expect, test } from 'vitest'
import {
  addClip, addEffect, cropAlike, cropAll, addMedia, addPart, changeEffect, duplicateClip, EditError, forgetUnused, moveEffect,
  movePart, removeClip, removeEffect, removeMedia, removePart, renameClip, renameProject,
  retimePart, setNote, setShape, sortEffects, updateMedia, verticalAgain,
} from '../../src/model/edit.ts'
import { planClip } from '../../src/render/plan.ts'
import { History } from '../../src/model/history.ts'
import {
  type Effect, MAX_EFFECTS, MAX_PARTS, type Media, newClip, newEffect, newPart, parseProject, type Project,
} from '../../src/model/project.ts'
import { goal, match, mine, part, projectWith, text, track } from './samples.ts'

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

const twoCuts = (one: Effect[], other: Effect[], width = 1920) => projectWith([{ id: 'c', name: 'C', finish: [],
  parts: [part('p', 1, 5, one), { ...part('q', 1, 5, other), mediaId: 'other' }] }],
[match, { ...match, id: 'other', name: 'other.mkv', width }])
const widths = (project: Project | null) => project?.clips[0]!.parts.map(({ effects }) =>
  effects.flatMap((one) => one.type === 'crop' ? [one.width] : []))

test('the same crop for all is offered only if it helps, and never loses a real one', () => {
  const whole = { left: 0, top: 0, width: 1, height: 1 }
  const crop = (id: string, more: object = {}): Effect => ({ id, type: 'crop', ...whole, ...more })
  const table = { width: 0.3333 }
  // The one just added to the chosen cut still keeps everything.
  expect(widths(cropAlike(twoCuts([crop('a', table)], [crop('b')]), 'c', 'q'))).toEqual([[0.3333], [0.3333]])
  expect(widths(cropAlike(twoCuts([crop('a', table)], [crop('b', { width: 0.5 })]), 'c', 'q'))).toEqual([[0.5], [0.5]])
  expect(widths(cropAlike(twoCuts([crop('a', table)], []), 'c'))).toEqual([[0.3333], [0.3333]])
  // Alike already, or it wouldn't help.
  expect(cropAlike(twoCuts([crop('a', table)], [crop('b', table)]), 'c', 'p')).toBeNull()
  expect(cropAlike(twoCuts([crop('a')], []), 'c', 'p')).toBeNull()
  expect(cropAlike(twoCuts([crop('a', table)], [crop('b', table)], 1440), 'c', 'p')).toBeNull()
  expect(cropAlike(twoCuts([crop('a', table), vertical('v', 'center')], []), 'c', 'p')).toBeNull()
  expect(cropAlike(twoCuts([vertical('v', 'center'), crop('a', table)], [vertical('w', 'center')]), 'c', 'p')).toBeNull()
  // One of two crops in a cut is only half of what it keeps.
  expect(cropAlike(twoCuts([crop('a', table), crop('d', { height: 0.5 })], []), 'c', 'p')).toBeNull()
})

test('a crop is kept as the script has it', () => {
  const project = addEffect(goal(), p1, newEffect('crop', { span: { start: 0, end: 1 } }))
  const { id } = project.clips[0]!.parts[0]!.effects.at(-1)!
  const next = changeEffect(project, p1, id, { left: 1 / 3, width: 2 / 3 })
  expect(next.clips[0]!.parts[0]!.effects.at(-1)).toEqual({ id, type: 'crop', left: 0.333333, top: 0, width: 0.666667, height: 1 })
  expect(() => changeEffect(project, p1, id, { width: 1.2 })).toThrow(EditError)
})

const cutsAnd = (lists: Effect[][], after: Effect[], media?: Media[]) => projectWith([{ id: 'goal', name: 'Goal', finish: after,
  parts: lists.map((list, i) => ({ ...part(`q${i}`, 1, 5, list), mediaId: i && media ? 'other' : 'match' })) }], media)
const withOther = (width: number, height: number): Media[] => [match, { ...match, id: 'other', name: 'other.mkv', width, height }]
const typesIn = (project: Project) => [...project.clips[0]!.parts.map(({ effects }) => effects),
  project.clips[0]!.finish].map((all) => all.map(({ type }) => type))
const shownIn = (project: Project) => {
  const plan = planClip(project, 'goal')
  return { size: [plan.width, plan.height], first: plan.frameAt(0).steps, last: plan.frameAt(plan.frameCount - 1).steps }
}

describe('a crop of the whole clip, and then vertical', () => {
  const table = { left: 0, top: 0, width: 0.3333, height: 0.96 }
  const crop = (id: string, more: object = {}): Effect => ({ id, type: 'crop', ...table, ...more })
  const zoom: Effect = { id: 'z', type: 'zoom', amount: 2, position: 'right' }
  const slow: Effect = { id: 's', type: 'slow', factor: 0.5 }

  test('keeps the cropped part and makes that vertical, in one undo step', () => {
    const before = cutsAnd([[], [slow, zoom, text('t', 'Hi')]], [crop('c'), text('u', 'Ho')])
    const history = new History(before)
    const next = setShape(before, 'goal', 'center')
    history.push(next)
    expect(typesIn(next)).toEqual([['crop', 'vertical'], ['slow', 'zoom', 'crop', 'vertical', 'text'], ['text']])
    expect(parseProject(next)).toEqual(next)
    const { size, first } = shownIn(next)
    expect(size).toEqual([1080, 1920])
    expect(first[0]).toMatchObject({ type: 'crop', from: { x: 0, y: 0, width: 640, height: 1036 } })
    expect(setShape(next, 'goal', 'center')).toBe(next)
    expect(history.undo()).toBe(before)
  })
  test('gives the same picture again with Original, and vertical once more', () => {
    const wide = setShape(setShape(cutsAnd([[], []], [crop('c')]), 'goal', 'blur'), 'goal', null)
    expect(typesIn(wide)).toEqual([['crop'], ['crop'], []])
    expect(shownIn(wide).size).toEqual([640, 1036])
    expect(typesIn(setShape(wide, 'goal', 'blur'))).toEqual([['crop', 'vertical'], ['crop', 'vertical'], []])
  })
  test('a new cut gets the crop that all others have', () => {
    const project = setShape(cutsAnd([[], [zoom]], [crop('c')]), 'goal', 'center')
    // After a zoom, the same numbers would be another part.
    expect(typesIn(addPart(project, 'goal', newPart('match', 1, 2)))[2]).toEqual(['vertical'])
    const alike = setShape(cutsAnd([[], []], [crop('c')]), 'goal', 'center')
    const next = addPart(alike, 'goal', newPart('match', 1, 2))
    expect(typesIn(next)[2]).toEqual(['crop', 'vertical'])
    expect(parseProject(next)).toEqual(next)
    expect(typesIn(addPart(cutsAnd([[crop('a')], []], []), 'goal', newPart('match', 1, 2)))[2]).toEqual([])
    expect(typesIn(addPart(cutsAnd([[crop('a')], [crop('b', { left: 0.1 })]], []), 'goal', newPart('match', 1, 2)))[2]).toEqual([])
    expect(typesIn(addPart(alike, 'goal', part('own', 1, 2, [crop('x', { left: 0.5 })])))[2]).toEqual(['crop', 'vertical'])
  })
  test('a new cut does without a crop that would leave too little of it', () => {
    const project = cutsAnd([[crop('a', { width: 0.1 })]], [], withOther(320, 180))
    expect(typesIn(addPart(project, 'goal', newPart('other', 1, 2)))[1]).toEqual([])
    expect(typesIn(addPart(project, 'goal', newPart('match', 1, 2)))[1]).toEqual(['crop'])
  })
  test('cuts that are full do not take it', () => {
    const full: Effect[] = Array.from({ length: MAX_EFFECTS - 1 }, (_, i) => ({ id: `v${i}`, type: 'volume', amount: 1 }))
    const next = setShape(cutsAnd([full], [crop('c')]), 'goal', 'center')
    expect(typesIn(next)[1]).toEqual(['crop', 'vertical'])
    expect(parseProject(next)).toEqual(next)
  })
  test('of another size but the same shape, cuts take it too', () => {
    expect(typesIn(setShape(cutsAnd([[], []], [crop('c')], withOther(1280, 720)), 'goal', 'center')))
      .toEqual([['crop', 'vertical'], ['crop', 'vertical'], []])
  })
  test.each<[string, Project]>([
    ['cuts of other shapes', cutsAnd([[], []], [crop('c')], withOther(1440, 1080))],
    ['a cut with a crop of its own', cutsAnd([[crop('a')], []], [crop('c')])],
    ['too little left in a small recording', cutsAnd([[], []], [crop('c', { width: 0.1 })], withOther(320, 180))],
    ['a zoom before it', cutsAnd([[], []], [zoom, crop('c')])],
    ['a text before it', cutsAnd([[], []], [text('t', 'Hi'), crop('c')])],
    ['cuts that are vertical already', cutsAnd([[vertical('v', 'center')], [vertical('w', 'left')]], [crop('c')])],
    ['one vertical cut', cutsAnd([[], [vertical('w', 'left')]], [crop('c')])],
  ])('if the cuts cannot take it, vertical comes after it: %s', (_, project) => {
    const before = shownIn(project)
    const next = setShape(project, 'goal', 'blur')
    expect(typesIn(next)).toEqual([...typesIn(project).slice(0, -1), [...typesIn(project).at(-1)!, 'vertical']])
    const { size, first, last } = shownIn(next)
    expect(size).toEqual([1080, 1920])
    // All that was there is still done, and then it is made vertical.
    expect(first.slice(0, before.first.length)).toEqual(before.first)
    expect(last.slice(0, before.last.length)).toEqual(before.last)
    expect(setShape(next, 'goal', 'blur')).toBe(next)
    expect(typesIn(setShape(next, 'goal', 'center'))).toEqual(typesIn(next))
    expect(setShape(next, 'goal', null).clips[0]!.parts.flatMap(({ effects }) => effects).some(({ type }) => type === 'vertical')).toBe(false)
  })
  test('a cut with that order stays as it is, and is made vertical after it', () => {
    const project = cutsAnd([[vertical('v', 'left'), crop('a'), text('t', 'Hi')]], [])
    const next = setShape(project, 'goal', 'center')
    expect(typesIn(next)[0]).toEqual(['vertical', 'crop', 'vertical', 'text'])
    expect(shownIn(next).size).toEqual([1080, 1920])
    // Sorting may not put the crop on another picture.
    expect(typesIn(sortEffects(cutsAnd([[vertical('v', 'left'), crop('a'), text('t', 'Hi'), vertical('w', 'left')]], []),
      { clipId: 'goal', partId: 'q0' }))[0]).toEqual(['vertical', 'crop', 'vertical', 'text'])
  })
  test('a cut with its crop after text is not made vertical before that crop', () => {
    expect(typesIn(setShape(cutsAnd([[text('t', 'Hi'), crop('a')]], []), 'goal', 'center'))[0]).toEqual(['text', 'crop', 'vertical'])
  })
  test('one that keeps the whole picture is left alone', () => {
    const whole = { left: 0, top: 0, width: 1, height: 1 }
    expect(typesIn(setShape(cutsAnd([[]], [crop('c', whole)]), 'goal', 'center'))).toEqual([['vertical'], ['crop']])
  })
  test('can be put right where the crop is', () => {
    const project = cutsAnd([[vertical('v', 'blur')]], [crop('c'), text('t', 'Hi')])
    const next = verticalAgain(project, { clipId: 'goal' })
    expect(typesIn(next)).toEqual([['vertical'], ['crop', 'vertical', 'text']])
    expect(next.clips[0]!.finish[1]).toMatchObject({ fit: 'blur' })
    const inCut = verticalAgain(cutsAnd([[vertical('v', 'left'), crop('a')]], []), { clipId: 'goal', partId: 'q0' })
    expect(typesIn(inCut)[0]).toEqual(['vertical', 'crop', 'vertical'])
  })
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

const noteOf = (from: Project) => from.clips[0]!.parts.find((one) => one.id === 'p1')!.note
test('a note stays with its cut', () => {
  const noted = setNote(goal(), 'goal', 'p1', 'zoom at\nthe sphere ')
  expect(noteOf(noted)).toBe('zoom at\nthe sphere ')
  expect(noteOf(movePart(noted, 'goal', 'p1', 1))).toBe('zoom at\nthe sphere ')
  expect(noteOf(retimePart(noted, 'goal', 'p1', { start: 1870 }))).toBe('zoom at\nthe sphere ')
  expect(setNote(noted, 'goal', 'p1', 'zoom at\nthe sphere ')).toBe(noted)
  expect(setNote(noted, 'goal', 'p1', '').clips[0]!.parts[0]).not.toHaveProperty('note')
  expect(() => setNote(noted, 'goal', 'gone', 'x')).toThrow('This cut is no longer there.')
})

test('a font stays in the list without a text, and makes way for a new version only then', () => {
  const added = addMedia(goal(), mine)
  const used = changeEffect(added, p1, words(added).id, { font: 'mine' })
  const newer = { ...mine, id: 'newer', size: 91 }
  expect(() => addMedia(used, newer)).toThrow('There is already a file called')
  expect(() => removeMedia(used, 'mine')).toThrow('is used in Goal')
  const spare = forgetUnused(used, changeEffect(used, p1, words(used).id, { font: 'comic' }))
  expect(spare.media).toContainEqual(mine)
  const media = addMedia(spare, newer).media.filter((one) => one.kind === 'font')
  expect(media).toEqual([newer])
})
