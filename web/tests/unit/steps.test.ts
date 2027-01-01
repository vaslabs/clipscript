import { expect, test } from 'vitest'
import {
  addEffect, changeEffect, effectContext, forgetUnused, removeEffect, setShape, sortEffects,
} from '../../src/model/edit.ts'
import {
  type Clip, type Effect, effectProblem, type EffectType, newEffect, type Project,
} from '../../src/model/project.ts'
import {
  bestPlace, limitProblem, offered, orderWarning, readValue, shapeOf, shownValue, STEPS, stepOf,
} from '../../src/model/steps.ts'
import { badge, match, part, projectWith, text, track } from './samples.ts'

const media = [match, track, badge]
const span = { start: 1, end: 5 }
const make = (type: EffectType, more: object = {}): Effect => ({
  ...newEffect(type, { span, at: 1, mediaId: type === 'logo' ? 'badge' : 'track' }), ...more,
} as Effect)
const words = (id = 't') => text(id, 'Hello')
const clipWith = (cut: Effect[], finish: Effect[] = []): Clip =>
  ({ id: 'c', name: 'C', parts: [part('p', 1, 5, cut), part('q', 6, 9)], finish })
const types = (effects: readonly Effect[]) => effects.map((one) => one.type)

test('every effect has a name, a description and a summary', () => {
  for (const step of STEPS) {
    expect(step.name).toMatch(/^[A-Z]/)
    expect(step.about).toMatch(/\.$/)
    expect(step.summary(make(step.type) as never, media)).not.toMatch(/undefined|NaN/)
  }
})

const refused = (effect: Effect) => effectProblem(effect, media, span, 4) !== null

test('the limits on screen are the limits of the project', () => {
  let checked = 0
  for (const step of STEPS) {
    for (const one of step.fields) {
      if (one.kind !== 'number') continue
      const { key, min, max, step: by } = one
      expect(refused(make(step.type, { [key]: min }))).toBe(false)
      if (key !== 'length') expect(refused(make(step.type, { [key]: min - by }))).toBe(true)
      if (max !== undefined) {
        expect(refused(make(step.type, { [key]: max }))).toBe(false)
        expect(refused(make(step.type, { [key]: max + by }))).toBe(true)
      }
      checked++
    }
  }
  expect(checked).toBe(8)
})

test('every field changes a value that new effects have', () => {
  for (const step of STEPS)
    for (const field of step.fields)
      // Without times, these are there all the time. Without a font, it is Montserrat.
      if (field.kind !== 'font' && (field.kind !== 'range' || !field.optional || step.type === 'text'))
        expect(make(step.type)).toHaveProperty(field.key)
})

const field = (type: EffectType) => stepOf(type).fields.find((one) => one.kind === 'number')!

test('values are read as people type them, and refused in their own units', () => {
  expect(shownValue(field('slow'), 0.5)).toBe('0.5×')
  expect(shownValue(field('music'), 0.35)).toBe('35%')
  expect(shownValue(field('shake'), 0.035)).toBe('3.5%')
  expect(shownValue(field('fade-out'), 1.25)).toBe('1.25 s')
  expect(readValue(field('slow'), '0,25')).toBe(0.25)
  expect(readValue(field('slow'), ' .25x ')).toBe(0.25)
  expect(readValue(field('music'), '35')).toBe(0.35)
  expect(readValue(field('music'), '35 %')).toBe(0.35)
  expect(readValue(field('fade-out'), '2s')).toBe(2)
  for (const wrong of ['', 'fast', '1 2', '-1', '1e3']) expect(readValue(field('slow'), wrong)).toBeNull()
  expect(limitProblem(field('slow'), 1)).toBe('Speed goes from 0.1× to 0.99×.')
  expect(limitProblem(field('music'), 1.5)).toBe('Volume goes from 0% to 100%.')
  expect(limitProblem(field('music'), 1)).toBeNull()
  expect(limitProblem(field('fade-out'), 0)).toBe('Length must be at least 0.1 s.')
})

test('cuts and the whole clip offer what suits them', () => {
  expect(offered('cut', false).map((one) => one.name)).toEqual(['Text', 'Slow', 'Zoom', 'Crop', 'Mute'])
  expect(offered('cut', true).slice(5).map((one) => one.name))
    .toEqual(['Volume', 'Reduce noise', 'Shake', 'Black and white', 'Old tape'])
  expect(offered('clip', false).map((one) => one.name)).toEqual(['Text', 'Music', 'Logo', 'Fade out'])
  expect(offered('clip', true).slice(4).map((one) => one.name))
    .toEqual(['Crop', 'Mute', 'Volume', 'Reduce noise', 'Black and white', 'Old tape'])
})

test('a new effect goes where it works best, and never causes a warning', () => {
  expect(bestPlace([], 'text')).toBe(0)
  expect(bestPlace([words(), make('fade-out')], 'vertical')).toBe(0)
  expect(bestPlace([words(), make('fade-out')], 'text')).toBe(1)
  // Whatever order people add things in.
  for (const order of [STEPS, STEPS.toReversed()]) {
    const list: Effect[] = []
    for (const { type } of order)
      list.splice(bestPlace(list, type), 0, type === 'text' ? words() : make(type))
    expect(types(list)).toEqual(STEPS.map((one) => one.type))
    list.forEach((_, i) => expect(orderWarning(clipWith(list), list, i)).toBeNull())
  }
})

test.each<[EffectType, EffectType, RegExp]>([
  ['text', 'vertical', /^Vertical also shrinks or crops the text above it\./],
  ['text', 'shake', /^Shake also moves the text above it\./],
  ['text', 'vhs', /^Old tape also changes the text above it\./],
  ['music', 'mute', /^Mute also silences the music above it\./],
  ['music', 'denoise', /^Reduce noise also changes the music above it\./],
  ['fade-out', 'text', /stays bright/], ['fade-out', 'logo', /stays bright/],
  ['fade-out', 'music', /not fade/], ['fade-out', 'vhs', /not be fully dark/],
  ['fade-out', 'slow', /slows the fade/], ['fade-out', 'zoom', /usually comes last/],
])('after %s, %s has a warning, and one click puts it right', (first, second, says) => {
  const list = [first, second].map((type) => type === 'text' ? words(type) : make(type, { id: type }))
  for (const place of [{ clipId: 'c', partId: 'p' }, { clipId: 'c' }]) {
    const clip = place.partId ? clipWith(list) : clipWith([], list)
    const warning = orderWarning(clip, list, 1)
    expect(warning?.text).toMatch(says)
    expect(warning?.fix).toBe('sort')
    expect(orderWarning(clip, list, 0)).toBeNull()
    const fixed = sortEffects(projectWith([clip]), place).clips[0]!
    const after = place.partId ? fixed.parts[0]!.effects : fixed.finish
    expect(types(after)).toEqual([second, first])
    after.forEach((_, i) => expect(orderWarning(fixed, after, i)).toBeNull())
  }
})

const at = (start: number, end: number) => ({ range: { start, end } })
function warn(first: Effect, second: Effect) {
  const list = [first, second]
  return orderWarning(clipWith(list), list, 1)?.text
}

test('effects that are never there together are no reason to warn', () => {
  expect(warn(text('t', 'Hi', at(1, 2)), make('vhs', at(3, 4)))).toBeUndefined()
  expect(warn(text('t', 'Hi', at(1, 2)), make('vhs', at(2, 4)))).toBeUndefined()
  expect(warn(text('t', 'Hi', at(1, 2.1)), make('vhs', at(2, 4)))).toMatch(/^Old tape also changes/)
  expect(warn(words(), make('vhs', at(3, 4)))).toMatch(/^Old tape also changes/)
  expect(warn(make('music'), make('mute', at(3, 4)))).toMatch(/^Mute also silences/)
  expect(warn(make('fade-out'), make('vhs', at(1, 2)))).toBe('Fade out usually comes last.')
})

test('a crop warns about text before it, unless it keeps everything', () => {
  expect(warn(words(), make('crop'))).toBeUndefined()
  expect(warn(words(), make('crop', { width: 0.5 }))).toBe('Crop also cuts into the text above it.')
})

test('a crop after vertical says that the picture is no longer 9:16', () => {
  const [vertical, table] = [make('vertical'), make('crop', { id: 'c', width: 0.5 })]
  const wrong = { text: 'Crop comes after Vertical, so the picture is no longer 9:16.', fix: 'vertical' }
  const inCut = [vertical, table]
  expect(orderWarning(clipWith(inCut), inCut, 1)).toEqual(wrong)
  const finish = [table]
  expect(orderWarning(both([vertical], [vertical], finish), finish, 0)).toEqual(wrong)
  expect(orderWarning(both([vertical, words()], [vertical], finish), finish, 0)).toEqual(wrong)
  expect(shapeOf(both([vertical], [vertical], finish))).toEqual({ shape: 'cropped' })
  expect(shapeOf(both([vertical, table], [vertical]))).toEqual({ shape: 'cropped' })
  // Right again, or never wrong.
  const again = [table, vertical]
  expect(orderWarning(both([vertical], [vertical], again), again, 0)).toBeNull()
  expect(shapeOf(both([vertical], [vertical], again))).toEqual({ shape: 'vertical', picture: 'center' })
  const alike = [make('crop', { width: 0.5, height: 0.5 })]
  expect(orderWarning(both([vertical], [vertical], alike), alike, 0)).toBeNull()
  expect(orderWarning(both([], [], finish), finish, 0)).toBeNull()
  // Going into the cuts would be another part, so no fix is offered.
  expect(orderWarning(both([words()], [], again), again, 1)).toEqual({ text: 'Vertical also shrinks or crops the text in your cuts.' })
})

test('text without words yet is no reason to warn', () => {
  const list = [text('t', '  '), make('vertical')]
  expect(orderWarning(clipWith(list), list, 1)).toBeNull()
})

test('effects of the whole clip are compared with those in its cuts', () => {
  const warnFor = (type: EffectType, ...cut: Effect[]) => {
    const list = [make(type)]
    return orderWarning(clipWith(cut, list), list, 0)
  }
  expect(warnFor('vertical', words())).toEqual(
    { text: 'Vertical also shrinks or crops the text in your cuts.', fix: 'shape' })
  expect(warnFor('vhs', words())).toEqual({ text: 'Old tape also changes the text in your cuts.' })
  expect(warnFor('shake', words())?.text).toBe('Shake also moves the text in your cuts.')
  expect(warnFor('mute', make('music'))?.text).toBe('Mute also silences the music in your cuts.')
  expect(warnFor('denoise', make('music'))?.text).toBe('Reduce noise also changes the music in your cuts.')
  expect(warnFor('vertical')).toBeNull()
  expect(warnFor('music', make('fade-out'), words())).toBeNull()
})

test('moving vertical into the cuts takes that warning away', () => {
  const list = [make('vertical', { fit: 'blur' })]
  const clip = setShape(projectWith([clipWith([words()], list)]), 'c', 'blur').clips[0]!
  expect(clip.finish).toEqual([])
  expect(types(clip.parts[0]!.effects)).toEqual(['vertical', 'text'])
  expect(types(clip.parts[1]!.effects)).toEqual(['vertical'])
})

test('sorting a list in order changes nothing, and keeps equals as they were', () => {
  const project = projectWith([clipWith([words('a'), words('b')])])
  expect(sortEffects(project, { clipId: 'c', partId: 'p' })).toBe(project)
  const mixed = projectWith([clipWith([words('a'), make('zoom', { id: 'z' }), words('b')])])
  expect(sortEffects(mixed, { clipId: 'c', partId: 'p' }).clips[0]!.parts[0]!.effects
    .map((one) => one.id)).toEqual(['z', 'a', 'b'])
})

const both = (one: Effect[], other: Effect[], finish: Effect[] = []): Clip =>
  ({ ...clipWith(one, finish), parts: [part('p', 1, 5, one), part('q', 6, 9, other)] })

test('the shape of a clip', () => {
  const [fill, side, blur] = ['center', 'right', 'blur'].map((fit) => make('vertical', { fit }))
  expect(shapeOf(both([], []))).toEqual({ shape: 'original' })
  expect(shapeOf(both([fill!], []))).toEqual({ shape: 'mixed' })
  expect(shapeOf(both([fill!], [side!]))).toEqual({ shape: 'vertical', picture: 'center' })
  expect(shapeOf(both([blur!], [blur!]))).toEqual({ shape: 'vertical', picture: 'blur' })
  expect(shapeOf(both([blur!], [fill!]))).toEqual({ shape: 'vertical' })
  expect(shapeOf(both([], [], [blur!]))).toEqual({ shape: 'vertical', picture: 'blur' })
})

const song = (id: string): Effect => ({ id, type: 'music', mediaId: 'track', volume: 1 })
const names = (from: Project) => from.media.map((one) => one.id)

test('a file goes when its last effect goes, and only then', () => {
  const place = { clipId: 'c' }
  const project: Project = projectWith([clipWith([], [song('a'), song('b')])])
  const one = removeEffect(project, place, 'a')
  expect(forgetUnused(project, one)).toBe(one)
  const none = forgetUnused(one, removeEffect(one, place, 'b'))
  // The picture wasn't used before either, so nobody asked to remove it.
  expect(names(none)).toEqual(['match', 'badge'])
})

test('adding then changing every effect keeps to the limits', () => {
  let project = projectWith([clipWith([])])
  const place = { clipId: 'c', partId: 'p' }
  for (const { type } of STEPS) {
    const context = effectContext(project, place, { at: 1, mediaId: type === 'logo' ? 'badge' : 'track' })
    const effect = newEffect(type, context)
    project = addEffect(project, place, effect)
    for (const one of stepOf(type).fields)
      if (one.kind === 'number')
        project = changeEffect(project, place, effect.id, { [one.key]: one.min })
  }
  expect(project.clips[0]!.parts[0]!.effects).toHaveLength(STEPS.length)
})
