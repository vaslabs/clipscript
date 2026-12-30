import { expect, test } from 'vitest'
import type { Effect, Media, Part } from '../../src/model/project.ts'
import { beforeCrop, planClip, type RenderPlan, type Step } from '../../src/render/plan.ts'
import { heardIn } from '../../src/render/save.ts'
import { goal, match, part, projectWith, text, track } from './samples.ts'

const slower: Media = { ...match, id: 'slower', name: 'slower.mkv', fps: [30, 1] }
const square: Media = { ...match, id: 'square', name: 'square.mkv', width: 720, height: 720 }

function plan(parts: Part[], finish: Effect[] = [], media: Media[] = [match, slower, square, track]) {
  return planClip(projectWith([{ id: 'c', name: 'C', parts, finish }], media), 'c')
}
const sources = (of: RenderPlan) =>
  Array.from({ length: of.frameCount }, (_, n) => of.frameAt(n).sourceFrame)
const step = <T extends Step['type']>(of: RenderPlan, n: number, type: T) =>
  of.frameAt(n).steps.find((one): one is Extract<Step, { type: T }> => one.type === type)

test('twenty one-second cuts at 30 fps give exactly 600 frames', () => {
  const made = plan(Array.from({ length: 20 }, (_, i) =>
    ({ ...part(`p${i}`, i * 2 + 0.333, i * 2 + 1.333), mediaId: 'slower' })))
  expect(made.frameCount).toBe(600)
  expect(made.duration).toBe(20)
  expect([0, 29, 30, 599].map((n) => made.frameAt(n).part)).toEqual([0, 0, 1, 19])
})

test('frames are shared out so that uneven cuts never drift', () => {
  // What pipeline/join.py answers: three frames at 60 fps are 1.5 at 30, and they add up.
  const made = plan([{ ...part('a', 0, 1), mediaId: 'slower' },
    ...[1, 2, 3, 4].map((i) => part(`p${i}`, i, i + 0.05))])
  const each = [0, 1, 2, 3, 4].map((i) =>
    Array.from({ length: made.frameCount }, (_, n) => made.frameAt(n).part).filter((p) => p === i).length)
  expect(each[0]).toBe(30)
  expect(each.slice(1).toSorted()).toEqual([1, 1, 2, 2])
})

test('the size and rate are those of the first cut', () => {
  const made = plan([part('a', 1, 2), { ...part('b', 1, 2), mediaId: 'square' }])
  expect(made).toMatchObject({ width: 1920, height: 1080, fps: [60, 1], frameCount: 120 })
  expect(made.frameAt(0).steps).toEqual([])
  expect(step(made, 60, 'fit')).toEqual({
    type: 'fit', picture: { x: 420, y: 0, width: 1080, height: 1080 }, width: 1920, height: 1080,
  })
})

test('a cut starts at the first frame at or after its time', () => {
  // Frame 187 is at 3.11667 s, which is kept as 3.116.
  const made = plan([part('a', 3.116, 3.2)])
  expect(sources(made)).toEqual([187, 188, 189, 190, 191])
})

test('another frame rate is matched to the first cut\'s', () => {
  const made = plan([part('a', 0, 0.1), { ...part('b', 1, 1.1), mediaId: 'slower' }])
  expect(sources(made).slice(6)).toEqual([30, 30, 31, 31, 32, 32])
})

test('slow motion holds frames', () => {
  const half = plan([part('a', 1, 1.1, [{ id: 's', type: 'slow', factor: 0.5 }])])
  expect(sources(half)).toEqual([60, 60, 61, 61, 62, 62, 63, 63, 64, 64, 65, 65])
  const twice = plan([part('a', 1, 1.05, [{ id: 's', type: 'slow', factor: 0.5 }])],
    [{ id: 't', type: 'slow', factor: 0.5 }])
  expect(sources(twice)).toEqual([60, 60, 60, 60, 61, 61, 61, 61, 62, 62, 62, 62])
})

test('slow motion after slow motion counts whole frames', () => {
  // ffmpeg puts frame k of the first at trunc(k / 0.7) in the second.
  const made = plan([part('a', 1, 1.1, [{ id: 's', type: 'slow', factor: 0.5 }, { id: 't', type: 'slow', factor: 0.7 }])])
  expect(sources(made).slice(0, 10)).toEqual([60, 60, 61, 61, 61, 62, 62, 62, 63, 63])
})

test('without the clock of a file, slow motion uses the usual one', () => {
  const slow: Effect = { id: 's', type: 'slow', factor: 0.8 }
  const known = (timescale: number | undefined, name: string) => {
    const file: Media = { ...match, name, ...(timescale === undefined ? {} : { timescale }) }
    return sources(plan([part('a', 1, 2, [slow])], [], [file]))
  }
  expect(known(undefined, 'a.mkv')).toEqual(known(1000, 'a.mkv'))
  expect(known(undefined, 'a.mp4')).toEqual(known(15360, 'a.mp4'))
  expect(known(1000, 'a.mkv')).not.toEqual(known(15360, 'a.mp4'))
})

test('text after slow motion moves at full speed, and before it in slow motion', () => {
  const range = { start: 1.5, end: 2 }
  const slow: Effect = { id: 's', type: 'slow', factor: 0.5 }
  const after = plan([part('a', 1, 2, [slow, text('t', 'Hi', { range })])])
  const before = plan([part('a', 1, 2, [text('t', 'Hi', { range }), slow])])
  for (const made of [after, before]) {
    expect(step(made, 59, 'text')).toBeUndefined()
    expect(step(made, 60, 'text')).toMatchObject({ elapsed: 0 })
    expect(step(made, 119, 'text')).toBeDefined()
  }
  expect(step(after, 90, 'text')).toMatchObject({ elapsed: 0.5, duration: 1 })
  expect(step(before, 90, 'text')).toMatchObject({ elapsed: 0.25, duration: 0.5 })
})

test('text in the finish follows the joined clock', () => {
  const made = plan([part('a', 10, 11), part('b', 20, 21)],
    [text('t', '  Hi\nthere ', { range: { start: 0.9, end: 1.2 } })])
  const seen = Array.from({ length: 120 }, (_, n) => n).filter((n) => step(made, n, 'text'))
  expect([seen[0], seen.at(-1), seen.length]).toEqual([54, 71, 18])
  expect(step(made, 60, 'text')).toMatchObject({ words: 'Hi there', width: 1920, height: 1080 })
  expect(step(made, 60, 'text')!.elapsed).toBeCloseTo(0.1, 6)
})

test('text without words is left out, and text over everything stays to the end', () => {
  const made = plan([part('a', 1, 2)], [text('t', ' '), text('u', 'All')])
  expect(made.frameAt(0).steps).toHaveLength(1)
  expect(step(made, 59, 'text')).toMatchObject({ id: 'u', duration: 1 })
})

test('steps keep their order, each with the size of the picture it gets', () => {
  const made = plan([part('a', 1, 2, [
    text('t', 'Hi'), { id: 'z', type: 'zoom', amount: 2, position: 'right' },
    { id: 'v', type: 'vertical', fit: 'center' }, text('u', 'Ho'),
  ])])
  expect(made).toMatchObject({ width: 1080, height: 1920 })
  expect(made.frameAt(30).steps).toMatchObject([
    { type: 'text', id: 't', width: 1920, height: 1080 },
    { type: 'crop', from: { x: 960, y: 270, width: 960, height: 540 }, width: 1920, height: 1080 },
    { type: 'crop', from: { x: 656, y: 0, width: 608, height: 1080 }, width: 1080, height: 1920 },
    { type: 'text', id: 'u', width: 1080, height: 1920 },
  ])
})

const crop: Effect = { id: 'k', type: 'crop', left: 0.25, top: 0.1, width: 0.5, height: 0.8 }

test('a crop keeps its pixels and gives the video its shape', () => {
  const made = plan([part('a', 1, 2, [crop, { id: 'z', type: 'zoom', amount: 2, position: 'right' }]), part('b', 1, 2)])
  expect(made).toMatchObject({ width: 960, height: 864 })
  expect(made.frameAt(0).steps).toEqual([
    { type: 'crop', id: 'k', from: { x: 480, y: 108, width: 960, height: 864 }, width: 960, height: 864 },
    { type: 'crop', from: { x: 480, y: 216, width: 480, height: 432 }, width: 960, height: 864 }])
  expect(step(made, 60, 'fit')!.picture).toEqual({ x: 0, y: 162, width: 960, height: 540 })
})

test('an odd recording is used without its last row and column', () => {
  const odd: Media = { ...match, id: 'odd', name: 'odd.mkv', width: 321, height: 181 }
  const made = plan([{ ...part('a', 1, 2, [crop]), mediaId: 'odd' }], [], [odd])
  expect(step(made, 0, 'crop')!.from).toEqual({ x: 80, y: 18, width: 160, height: 144 })
  expect(plan([{ ...part('a', 1, 2), mediaId: 'odd' }], [], [odd])).toMatchObject({ width: 320, height: 180 })
})

test('while its part is chosen, a crop and what comes after it are left out', () => {
  const zoom: Effect = { id: 'z', type: 'zoom', amount: 2, position: 'right' }
  const made = plan([part('a', 1, 2), part('b', 1, 2, [zoom, crop, text('t', 'Hi')])], [text('u', 'Ho')])
  const before = beforeCrop(made, 'k', { width: 1920, height: 1080 })
  expect(before).toMatchObject({ width: 1920, height: 1080, frameCount: 120 })
  expect(before.frameAt(60).steps.map(({ type }) => type)).toEqual(['crop'])
  expect(before.frameAt(60).steps[0]).not.toHaveProperty('id')
  expect(before.frameAt(0).steps.map(({ type }) => type)).toEqual(['text'])
  const tall = plan([part('a', 1, 2, [{ id: 'v', type: 'vertical', fit: 'center' }]), part('b', 1, 2, [crop])])
  const wide = beforeCrop(tall, 'k', { width: 1920, height: 1080 })
  expect(wide.frameAt(0).steps.at(-1)).toMatchObject({ type: 'fit', width: 1920, height: 1080 })
  expect(wide.frameAt(60).steps).toEqual([])
})

test('a vertical video over its own blur', () => {
  const made = plan([part('a', 1, 2, [{ id: 'v', type: 'vertical', fit: 'blur' }])])
  expect(made.frameAt(0).steps).toEqual([{
    type: 'blur', back: { x: 656, y: 0, width: 608, height: 1080 },
    front: { x: 0, y: 656, width: 1080, height: 608 }, width: 1080, height: 1920,
  }])
})

test('a fade ends in black on the last frame', () => {
  const made = plan([part('a', 1, 3)], [{ id: 'f', type: 'fade-out', length: 1 }])
  expect(step(made, 60, 'fade')).toBeUndefined()
  expect(step(made, 90, 'fade')!.brightness).toBeCloseTo(1 - 30 / 59, 6)
  expect(step(made, 119, 'fade')).toEqual({ type: 'fade', brightness: 0 })
})

test('a shake starts hard, calms down and stays inside the picture', () => {
  const made = plan([part('a', 1, 3, [
    { id: 's', type: 'shake', range: { start: 1.5, end: 2 }, strength: 0.03 }])])
  expect(step(made, 29, 'shake')).toBeUndefined()
  expect(step(made, 60, 'shake')).toBeUndefined()
  // At first both swings are at their furthest.
  const first = step(made, 30, 'shake')!.from
  expect([first.x, first.y, first.width, first.height].map((one) => Math.round(one * 100) / 100))
    .toEqual([57.6 + 32.4, 32.4 + 32.4, 1804.8, 1015.2])
  for (let n = 30; n < 60; n++) {
    const { x, y, width, height } = step(made, n, 'shake')!.from
    expect(Math.min(x, y, 1920 - x - width, 1080 - y - height)).toBeGreaterThanOrEqual(-1e-6)
  }
})

test('looks and logos', () => {
  const badge: Media = { ...track, id: 'badge', kind: 'image', name: 'badge.png' }
  const made = plan([part('a', 1, 2, [{ id: 'b', type: 'black-and-white' }])], [
    { id: 'v', type: 'vhs', strength: 0.5 },
    { id: 'l', type: 'logo', mediaId: 'badge', size: 0.15, position: 'top-right' }], [match, badge])
  expect(made.frameAt(0).steps).toEqual([
    { type: 'black-and-white' }, { type: 'vhs', strength: 0.5 },
    { type: 'logo', mediaId: 'badge', size: 0.15, position: 'top-right', width: 1920, height: 1080 }])
})

test('looks for a part of the time are on the frames of a zoom', () => {
  const range = { start: 1.31, end: 1.77 }
  const slow: Effect = { id: 's', type: 'slow', factor: 0.5, range: { start: 1.2, end: 1.5 } }
  for (const before of [[], [slow]]) {
    const frames = (effect: Effect, type: Step['type']) => {
      const made = plan([part('a', 1, 2, [...before, effect]), part('b', 3, 4)])
      return Array.from({ length: made.frameCount }, (_, n) => step(made, n, type) ? [n] : []).flat()
    }
    const zoomed = frames({ id: 'z', type: 'zoom', amount: 2, position: 'top', range }, 'crop')
    expect(zoomed.length).toBeGreaterThan(20)
    expect(frames({ id: 'b', type: 'black-and-white', range }, 'black-and-white')).toEqual(zoomed)
    expect(frames({ id: 'v', type: 'vhs', strength: 0.5, range }, 'vhs')).toEqual(zoomed)
  }
})

test('sound that changes for a part of the time, after slow motion', () => {
  const range = { start: 2, end: 3 }
  const { sound } = plan([part('a', 1, 5, [{ id: 's', type: 'slow', factor: 0.5 },
    { id: 'm', type: 'mute', range }, { id: 'v', type: 'volume', amount: 3, range }])])
  const played = { start: 2, end: 4 }
  expect(sound.parts[0]!.changes).toEqual([{ type: 'slow', factor: 0.5, length: 8 },
    { type: 'mute', part: played }, { type: 'volume', amount: 3, part: played }])
})

test('the sound of the golden example', () => {
  const { sound } = planClip(goal(), 'goal')
  expect(sound).toEqual({
    hasSound: true,
    parts: [
      { mediaId: 'match', start: 1869, length: 5.9, duration: 5.9, changes: [] },
      { mediaId: 'match', start: 1872, length: 2, duration: 4, changes: [
        { type: 'slow', factor: 0.5, length: 4 }] },
    ],
    changes: [
      { type: 'music', mediaId: 'track', volume: 0.5, length: 9.9 },
      { type: 'fade-out', start: 8.9, length: 1 },
    ],
  })
})

test('mute removes only the sound so far', () => {
  const music: Effect = { id: 'm', type: 'music', mediaId: 'track', volume: 1 }
  const mute: Effect = { id: 'x', type: 'mute' }
  expect(plan([part('a', 1, 2, [mute, music])]).sound).toMatchObject({ hasSound: true })
  expect(plan([part('a', 1, 2, [music, mute])]).sound).toMatchObject({ hasSound: false })
  expect(plan([part('a', 1, 2, [mute]), part('b', 1, 2)]).sound).toMatchObject({ hasSound: true })
  const partly: Effect = { ...mute, range: { start: 1, end: 1.5 } }
  const silent: Media = { ...match, hasAudio: false }
  expect(plan([part('a', 1, 2, [partly])]).sound).toMatchObject({ hasSound: true })
  expect(plan([part('a', 1, 2, [music, partly])], [], [silent, track]).sound).toMatchObject({ hasSound: true })
  expect(plan([part('a', 1, 2, [partly])], [], [silent]).sound).toMatchObject({ hasSound: false })
  const made = plan([part('a', 1, 2, [{ id: 'v', type: 'volume', amount: 2 }])], [], [silent]).sound
  expect(made).toMatchObject({ hasSound: false, parts: [{ mediaId: null }] })
})

const heard = (...finish: Effect[]) => [...heardIn(plan([part('a', 1, 2)], finish).sound)]

test('a recording or song is needed unless all of it is muted', () => {
  const music: Effect = { id: 'm', type: 'music', mediaId: 'track', volume: 1 }
  expect(heard(music, { id: 'q', type: 'mute' })).toEqual([])
  expect(heard({ id: 'q', type: 'mute' }, music)).toEqual(['track'])
  expect(heard(music, { id: 'q', type: 'mute', range: { start: 0, end: 0.9 } })).toEqual(['match', 'track'])
})

test('frames outside the clip, and clips without cuts, are refused', () => {
  const made = plan([part('a', 1, 2)])
  expect(() => made.frameAt(-1)).toThrow(RangeError)
  expect(() => made.frameAt(60)).toThrow(RangeError)
  expect(() => plan([])).toThrow('no cuts')
  for (const unknown of ['width', 'fps', 'hasAudio'] as const) {
    const file = { ...match }
    delete file[unknown]
    expect(() => plan([part('a', 1, 2)], [], [file])).toThrow('unknown')
  }
})
