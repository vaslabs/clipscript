import { describe, expect, test } from 'vitest'
import {
  EditError, type Effect, type EffectType, MAX_PARTS, newClip, newEffect, newPart, newProject, type Media,
  parseProject, toStore, ProjectError,
} from '../../src/model/project.ts'
import { badge, goal, match, mine, part, projectWith, text, track } from './samples.ts'

/** The message for a project after `change`, which breaks it. */
function refusal(change: (project: any) => void): string {
  const project = structuredClone(goal())
  change(project)
  try {
    parseProject(project)
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectError)
    return (error as Error).message
  }
  throw new Error('it was accepted')
}

test('a valid project comes back equal, also through JSON', () => {
  expect(parseProject(goal())).toEqual(goal())
  expect(parseProject(JSON.parse(JSON.stringify(goal())))).toEqual(goal())
})

test('the input is not changed or shared', () => {
  const input = goal()
  const parsed = parseProject(input)
  expect(input).toEqual(goal())
  expect(parsed.clips[0]!.parts).not.toBe(input.clips[0]!.parts)
})

test('unknown fields are dropped everywhere', () => {
  const input = structuredClone(goal()) as any
  for (const place of [input, input.media[0], input.clips[0], input.clips[0].parts[0],
    input.clips[0].parts[0].effects[0], input.clips[0].parts[0].effects[0].range,
    input.clips[0].finish[0]]) place.extra = '<script>'
  expect(parseProject(input)).toEqual(goal())
})

test('a newer version is refused with the reason', () => {
  expect(refusal((p) => { p.version = 4 })).toContain('made by a newer version')
  // Even if everything else has changed too.
  expect(() => parseProject({ format: 'clipscript-project', version: 9 }))
    .toThrow('made by a newer version')
})

test.each([null, undefined, 3, 'x', [], {}, { format: 'other', version: 1 }])(
  '%j is not a project', (value) => {
    expect(() => parseProject(value)).toThrow('This is not a Clipscript Studio project.')
  })

test('messages say where the mistake is', () => {
  expect(refusal((p) => { p.clips[0].parts[1].end = 1800 }))
    .toBe('This project is damaged: clip 1, cut 2: the end must be after the start.')
})

const slow = (p: any) => p.clips[0].parts[1].effects[0]
const zoom = (p: any) => p.clips[0].parts[1].effects[1]
const words = (p: any) => p.clips[0].parts[0].effects[0]
const [vertical, music, fade] = [0, 1, 2].map((i) => (p: any) => p.clips[0].finish[i])
const finish = (effect: object) => (p: any) => { p.clips[0].finish = [{ id: 'x', ...effect }] }

test.each<[string, (project: any) => void]>([
  ['version 0', (p) => { p.version = 0 }],
  ['no name', (p) => { delete p.name }],
  ['an id that is markup', (p) => { p.id = '<img>' }],
  ['a bad date', (p) => { p.createdAt = 'yesterday' }],
  ['media not a list', (p) => { p.media = {} }],
  ['an unknown kind', (p) => { p.media[0].kind = 'virus' }],
  ['a repeated media name', (p) => { p.media[1].name = 'match.mkv' }],
  ['a media name that differs only in case', (p) => { p.media[1].name = 'MATCH.mkv' }],
  ['a repeated id', (p) => { p.media[1].id = 'match' }],
  ['a repeated part id', (p) => { p.clips[0].parts[1].id = 'p1' }],
  ['a repeated effect id', (p) => { p.clips[0].finish[1].id = 't1' }],
  ['a folder in a name', (p) => { p.media[0].name = 'a/b.mkv' }],
  ['a Windows folder in a name', (p) => { p.media[0].name = 'a\\b.mkv' }],
  ['the folder above', (p) => { p.media[0].name = '..' }],
  ['a line break in a name', (p) => { p.media[0].name = 'a\nb.mkv' }],
  ['the name of our own file', (p) => { p.media[0].name = 'project.json' }],
  ['a negative size', (p) => { p.media[0].size = -1 }],
  ['a frame rate of nothing', (p) => { p.media[0].fps = [60, 0] }],
  ['an unknown recording', (p) => { p.clips[0].parts[0].mediaId = 'gone' }],
  ['a cut from music', (p) => { p.clips[0].parts[0].mediaId = 'track' }],
  ['a negative start', (p) => { p.clips[0].parts[0].start = -1 }],
  ['not a number', (p) => { p.clips[0].parts[0].start = Number.NaN }],
  ['endless', (p) => { p.clips[0].parts[0].end = Infinity }],
  ['a number as text', (p) => { p.clips[0].parts[0].end = '1874.9' }],
  ['an empty cut', (p) => { p.clips[0].parts[1].end = 1872 }],
  ['a cut under a millisecond', (p) => { p.clips[0].parts[1].end = 1872.0004 }],
  ['a cut past the end', (p) => { p.clips[0].parts[1].end = 2797 }],
  ['101 parts', (p) => {
    p.clips[0].parts = Array.from({ length: 101 }, (_, i) => part(`q${i}`, 1, 2))
  }],
  ['an unknown effect', (p) => { slow(p).type = 'explode' }],
  ['a type from the prototype', (p) => { slow(p).type = 'constructor' }],
  ['slow 0.09', (p) => { slow(p).factor = 0.09 }],
  ['slow 1', (p) => { slow(p).factor = 1 }],
  ['zoom 0.9', (p) => { zoom(p).amount = 0.9 }],
  ['zoom 10.1', (p) => { zoom(p).amount = 10.1 }],
  ['an unknown position', (p) => { zoom(p).position = 'middle' }],
  ['an unknown fit', (p) => { vertical!(p).fit = 'stretch' }],
  ['no words', (p) => { delete words(p).words }],
  ['text before the cut', (p) => { words(p).range.start = 1868 }],
  ['text after the cut', (p) => { words(p).range.end = 1875 }],
  ['a backwards text', (p) => { words(p).range = { start: 1874, end: 1873 } }],
  ['an unknown animation', (p) => { words(p).animation = 'spin' }],
  ['an unknown size', (p) => { words(p).size = 'huge' }],
  ['a color name', (p) => { words(p).color = 'red' }],
  ['music that is missing', (p) => { music!(p).mediaId = 'gone' }],
  ['music that is a picture', (p) => { music!(p).mediaId = 'badge' }],
  ['music that is silent', (p) => { p.media[1].hasAudio = false }],
  ['volume 1.1', (p) => { music!(p).volume = 1.1 }],
  ['volume -0.1', (p) => { music!(p).volume = -0.1 }],
  ['a fade of 0', (p) => { fade!(p).length = 0 }],
  ['a fade longer than the clip', (p) => { fade!(p).length = 10 }],
  ['an unknown denoise', finish({ type: 'denoise', mode: 'loud' })],
  ['a logo that is a recording', finish({ type: 'logo', mediaId: 'match', size: 0.1, position: 'top' })],
  ['a logo of 0', finish({ type: 'logo', mediaId: 'badge', size: 0.009, position: 'top' })],
  ['a logo of 1.1', finish({ type: 'logo', mediaId: 'badge', size: 1.1, position: 'top' })],
  ['zoom past the end', finish({ type: 'zoom', amount: 2, position: 'center', range: { start: 9, end: 10 } })],
  ['shake without a time', finish({ type: 'shake', strength: 0.03 })],
  ['shake past the end', finish({ type: 'shake', strength: 0.03, range: { start: 9, end: 10 } })],
  ['shake 0.004', finish({ type: 'shake', strength: 0.004, range: { start: 0, end: 1 } })],
  ['shake 0.11', finish({ type: 'shake', strength: 0.11, range: { start: 0, end: 1 } })],
  ['vhs 1.1', finish({ type: 'vhs', strength: 1.1 })],
  ...(['mute', 'black-and-white', 'vhs', 'volume'] as const).flatMap((type): [string, (p: any) => void][] => [
    [`${type} past the end`, finish({ type, strength: 0.5, amount: 2, range: { start: 9, end: 10 } })],
    [`a backwards ${type}`, finish({ type, strength: 0.5, amount: 2, range: { start: 2, end: 1 } })]]),
  ['a crop without a height', finish({ type: 'crop', left: 0, top: 0, width: 1 })],
  ['a crop from -0.1', finish({ type: 'crop', left: -0.1, top: 0, width: 1, height: 1 })],
  ['a crop 1.1 wide', finish({ type: 'crop', left: 0, top: 0, width: 1.1, height: 1 })],
  ['a crop past the right', finish({ type: 'crop', left: 0.6, top: 0, width: 0.5, height: 1 })],
  ['a crop past the bottom', finish({ type: 'crop', left: 0, top: 0.6, width: 1, height: 0.5 })],
  ['volume effect 10.1', finish({ type: 'volume', amount: 10.1 })],
])('%s is refused', (_, change) => {
  expect(refusal(change)).toMatch(/^This project is damaged: .+\.$/)
})

test('the limits themselves are allowed', () => {
  const effects: Effect[] = [
    { id: 'a', type: 'slow', factor: 0.1 }, { id: 'b', type: 'slow', factor: 0.99 },
    { id: 'c', type: 'zoom', amount: 1, position: 'center' },
    { id: 'd', type: 'zoom', amount: 10, position: 'center' },
    { id: 'e', type: 'music', mediaId: 'track', volume: 0 },
    { id: 'f', type: 'music', mediaId: 'track', volume: 1 },
    { id: 'g', type: 'logo', mediaId: 'badge', size: 0.01, position: 'top' },
    { id: 'h', type: 'logo', mediaId: 'badge', size: 1, position: 'top' },
    { id: 'i', type: 'shake', range: { start: 0, end: 1 }, strength: 0.005 },
    { id: 'j', type: 'shake', range: { start: 9, end: 100 }, strength: 0.1 },
    { id: 'k', type: 'vhs', strength: 0 }, { id: 'l', type: 'vhs', strength: 1 },
    { id: 'm', type: 'volume', amount: 0 }, { id: 'n', type: 'volume', amount: 10 },
    { id: 'o', type: 'mute' }, { id: 'p', type: 'black-and-white' },
    { id: 'q', type: 'denoise', mode: 'voice' }, text('r', ''),
    { id: 's', type: 'mute', range: { start: 0, end: 1 } },
    { id: 't', type: 'black-and-white', range: { start: 9, end: 100 } },
    { id: 'u', type: 'vhs', strength: 0.5, range: { start: 1, end: 2 } },
    { id: 'v', type: 'volume', amount: 2, range: { start: 1, end: 2 } },
    { id: 'w', type: 'crop', left: 0, top: 0, width: 1, height: 1 },
    { id: 'x', type: 'crop', left: 0.7, top: 0.1, width: 0.3, height: 0.9 },
  ]
  const parts = Array.from({ length: MAX_PARTS }, (_, i) => part(`q${i}`, i, i + 1))
  const project = projectWith([{ id: 'full', name: 'Full', parts, finish: effects }])
  expect(parseProject(project)).toEqual(project)
})

test('a project without clips gets an empty one, so there is always something to edit', () => {
  const parsed = parseProject(projectWith([]))
  expect(parsed.clips).toMatchObject([{ name: 'Clip 1', parts: [], finish: [] }])
})

test('media details that are not known yet may be left out', () => {
  const bare = { id: 'match', kind: 'recording', name: 'match.mkv', size: 1, lastModified: 0 } as const
  const project = projectWith([{ id: 'c', name: 'C', parts: [part('p', 1, 9999)], finish: [] }], [bare])
  expect(parseProject(project)).toEqual(project)
})

test('new things start valid, with their own ids', () => {
  const project = newProject('My match')
  expect(project).toMatchObject({ name: 'My match', version: 1, media: [] })
  expect(project.clips).toHaveLength(1)
  expect(parseProject(project)).toEqual(project)
  expect(newClip('A').id).not.toBe(newClip('A').id)
  expect(newPart('match', 1.23456, 2)).toMatchObject({ start: 1.234, end: 2, effects: [] })
})

describe('a new effect', () => {
  const span = { start: 100, end: 110 }
  test.each<[EffectType, object]>([
    ['slow', { factor: 0.5 }], ['zoom', { amount: 2, position: 'center' }],
    ['vertical', { fit: 'center' }],
    ['text', { words: '', animation: 'pop', position: 'bottom', size: 'default', color: '#ffffff' }],
    ['music', { mediaId: 'track', volume: 0.5 }], ['mute', {}], ['denoise', { mode: 'gentle' }],
    ['fade-out', { length: 1 }], ['black-and-white', {}],
    ['logo', { mediaId: 'track', size: 0.15, position: 'top-right' }],
    ['shake', { strength: 0.03, range: { start: 100, end: 100.5 } }], ['vhs', { strength: 0.5 }],
    ['volume', { amount: 2 }],
  ])('%s has the defaults of the plan', (type, fields) => {
    const { id, ...rest } = newEffect(type, { span, mediaId: 'track' })
    expect(id).toBeTruthy()
    expect(rest).toEqual({ type, ...fields })
  })
  test('text at a moment lasts 2 s, or until the end', () => {
    expect(newEffect('text', { span, at: 105 })).toMatchObject({ range: { start: 105, end: 107 } })
    expect(newEffect('text', { span, at: 109 })).toMatchObject({ range: { start: 109, end: 110 } })
  })
  const newZoom = (at?: number, later: Effect[] = []) =>
    newEffect('zoom', { span, effects: later, ...(at !== undefined && { at }) })
  test('a zoom lasts from a moment to the end, or to the next zoom', () => {
    expect(newZoom(105)).toMatchObject({ range: { start: 105, end: 110 } })
    expect(newZoom(100)).not.toHaveProperty('range')
    expect(newZoom()).not.toHaveProperty('range')
    expect(newZoom(100, [newZoom(105)])).toMatchObject({ range: { start: 100, end: 105 } })
    expect(newZoom(107, [newZoom(105)])).toMatchObject({ range: { start: 107, end: 110 } })
  })
  test.each(['mute', 'black-and-white', 'vhs', 'volume'] as const)('%s does too', (type) => {
    const later = newEffect(type, { span, at: 105 })
    expect(later).toMatchObject({ range: { start: 105, end: 110 } })
    expect(newEffect(type, { span, at: 100 })).not.toHaveProperty('range')
    expect(newEffect(type, { span, at: 102, effects: [later] })).toMatchObject({ range: { start: 102, end: 105 } })
  })
  test('slow motion does too, and text after it covers less of the recording', () => {
    const slower = newEffect('slow', { span, at: 105 })
    expect(slower).toMatchObject({ factor: 0.5, range: { start: 105, end: 110 } })
    expect(newEffect('slow', { span, at: 100 })).not.toHaveProperty('range')
    const textAt = (at: number) => newEffect('text', { span, at, effects: [slower] })
    expect(textAt(101)).toMatchObject({ range: { start: 101, end: 103 } })
    expect(textAt(104)).toMatchObject({ range: { start: 104, end: 105.5 } })
    expect(textAt(106)).toMatchObject({ range: { start: 106, end: 107 } })
  })
  test('needs a moment inside the cut', () => {
    expect(() => newEffect('text', { span, at: 110 })).toThrow(EditError)
    expect(() => newEffect('shake', { span, at: 99 })).toThrow('inside')
  })
  test('needs its file', () => {
    expect(() => newEffect('music', { span })).toThrow('Choose a music file first.')
    expect(() => newEffect('logo', { span })).toThrow('Choose a picture first.')
  })
  test('a fade fits a short cut', () => {
    expect(newEffect('fade-out', { span: { start: 5, end: 5.4 } })).toMatchObject({ length: 0.4 })
  })
})

test('samples are what they say', () => {
  expect([match.kind, track.kind, badge.kind]).toEqual(['recording', 'music', 'image'])
})

test('the clock of a file is kept if it can be used, and dropped if not', () => {
  const project: any = goal()
  for (const value of [100, undefined, 0, -1, 1, 2, 99, 150.5, 'x', null, 2e9]) {
    project.media[0].timescale = value
    expect(parseProject(project).media[0]!.timescale).toBe(value === 100 ? value : undefined)
  }
})

test('notes are read back, and old projects have none', () => {
  const project = goal()
  expect(parseProject(project).clips[0]!.parts[0]).not.toHaveProperty('note')
  project.clips[0]!.parts[0]!.note = 'zoom at the sphere'
  expect(parseProject(project).clips[0]!.parts[0]!.note).toBe('zoom at the sphere')
  Object.assign(project.clips[0]!.parts[0]!, { note: 5 })
  expect(() => parseProject(project)).toThrow('This project is damaged: clip 1, cut 1: the note is missing.')
})

test('a font makes a project that older versions of Studio refuse instead of dropping it', () => {
  const project = goal()
  expect(toStore(project)).toEqual({ ...project, version: 1 })
  project.clips[0]!.parts[0]!.effects.push(text('f', 'Hi', { font: 'comic' }))
  const stored = structuredClone(toStore(project))
  expect(stored.version).toBe(2)
  expect(parseProject(stored)).toEqual(project)
  const unknown = structuredClone(stored)
  Object.assign(unknown.clips[0]!.parts[0]!.effects.at(-1)!, { font: 'papyrus' })
  expect(() => parseProject(unknown)).toThrow('the font is missing')
})

test('a font of their own needs its file, with a name that a script takes for a font', () => {
  const project = { ...goal(), media: [...goal().media, mine] }
  // The version before reads 2, but would call the project damaged.
  expect(toStore(project).version).toBe(3)
  project.clips[0]!.parts[0]!.effects.push(text('f', 'Hi', { font: 'mine' }))
  expect(parseProject(structuredClone(toStore(project)))).toEqual(project)
  const wrong = (change: (media: Media) => void) => {
    const copy = structuredClone(toStore(project))
    change(copy.media.at(-1)!)
    return () => parseProject(copy)
  }
  expect(wrong((one) => { one.kind = 'image' })).toThrow('the font is missing')
  expect(wrong((one) => { one.name = 'mine.woff' })).toThrow('not a .ttf or .otf file')
})
