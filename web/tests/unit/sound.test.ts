import { expect, test } from 'vitest'
import type { SoundChange, SoundPart } from '../../src/render/plan.ts'
import { prepareSound, type SoundReader, type Stereo } from '../../src/render/sound.ts'
import { measureTone } from '../media.ts'

const RATE = 48_000

/** A file whose sound is given by a formula, from 0 to `length` seconds. */
type Made = (seconds: number) => number | [number, number]
const tone = (pitch: number, level = 0.5): Made => (t) => level * Math.sin(2 * Math.PI * pitch * t)
/** Always the same for the same moment, like a file. */
const noise = (level: number): Made => (t) => {
  const mixed = Math.sin(Math.round(t * RATE) * 12.9898) * 43758.5453
  return level * (2 * (mixed - Math.floor(mixed)) - 1)
}

function reader(files: Record<string, [Made, number]>, asked: [number, number][] = []): SoundReader {
  return async (mediaId, start, end) => {
    asked.push([start, end])
    const [made, length] = files[mediaId]!
    const count = Math.round((end - start) * RATE)
    const [left, right] = [new Float32Array(count), new Float32Array(count)]
    for (let i = 0; i < count; i++) {
      const at = start + i / RATE
      const value = at < -1e-9 || at >= length - 1e-9 ? 0 : made(at)
      ;[left[i], right[i]] = typeof value === 'number' ? [value, value] : value
    }
    return { left, right }
  }
}

const from = (length: number, changes: SoundChange[] = [], more: Partial<SoundPart> = {}): SoundPart =>
  ({ mediaId: 'rec', start: 0, length, changes, duration: length, ...more })

function planned(parts: SoundPart[], changes: SoundChange[] = []) {
  return { sound: { hasSound: true, parts, changes }, duration: parts.reduce((sum, one) => sum + one.duration, 0) }
}

const music = (volume: number, length: number): SoundChange =>
  ({ type: 'music', mediaId: 'song', volume, length })
const slow = (factor: number, length: number): SoundChange => ({ type: 'slow', factor, length })
const peak = ({ left, right }: Stereo) =>
  Math.max(...[left, right].map((side) => side.reduce((most, one) => Math.max(most, Math.abs(one)), 0)))

/** An 80 Hz tone on the left; on the right a beep from 1 s on. */
const beep: Made = (t) => [0.4 * Math.sin(2 * Math.PI * 80 * t), t >= 1 ? 0.4 * Math.sin(2 * Math.PI * 900 * t) : 0]
/** A tone with a very short, much louder moment at 1 s. */
const click: Made = (t) => 0.4 * Math.sin(2 * Math.PI * 440 * t) + (Math.abs(t - 1) < 0.0005 ? 0.6 : 0)
const loud = () => reader({ rec: [noise(0.8), 60], song: [tone(200, 0.9), 60] })

/** The pitch, from the time between the first and last upward crossing of zero. */
function pitchOf(sound: Float32Array): number {
  const at: number[] = []
  for (let i = 1; i < sound.length; i++) {
    const [before, now] = [sound[i - 1]!, sound[i]!]
    if (before < 0 && now >= 0) at.push(i - now / (now - before))
  }
  return (at.length - 1) * RATE / (at.at(-1)! - at[0]!)
}

test.each([0.5, 0.25, 0.1, 0.9, 1 / 3])('slowed to %f, a tone keeps its pitch and level', async (factor) => {
  const length = 2 / factor
  const clip = prepareSound(
    planned([from(2, [slow(factor, length)], { duration: length })]), reader({ rec: [tone(440), 2] }))
  const { left, right } = await clip.read(0, clip.duration)
  expect(left.length).toBe(Math.round(length * RATE))
  const inside = left.subarray(2400, left.length - 4800)
  expect(Math.abs(pitchOf(inside) - 440)).toBeLessThan(1)
  // Over a short time, because windows are moved by whole samples, which is up to 0.2 Hz off.
  const { level, rest } = measureTone(inside.subarray(24000, 28800), 440)
  expect(level).toBeCloseTo(0.5, 2)
  expect(rest).toBeLessThan(0.01)
  // It lasts to the end.
  expect(measureTone(left.subarray(-7200, -2400), 440).level).toBeGreaterThan(0.45)
  expect(right).toEqual(left)
})

test('slow motion keeps low voices, both sides and the moment of a sound', async () => {
  const clip = prepareSound(planned([from(2, [slow(0.5, 4)], { duration: 4 })]), reader({ rec: [beep, 2] }))
  const { left, right } = await clip.read(0, 4)
  expect(measureTone(left.subarray(4800, 91200), 80).rest).toBeLessThan(0.02)
  const starts = right.findIndex((one) => Math.abs(one) > 0.1) / RATE
  expect(Math.abs(starts - 2)).toBeLessThan(0.03)
})

test('any stretch is the same as that part of the whole', async () => {
  const parts = [
    from(5.5, [slow(0.5, 11), { type: 'volume', amount: 3 }], { start: 1.25, duration: 11 }),
    from(1, [music(0.7, 1)], { duration: 1 }),
  ]
  const finish: SoundChange[] = [
    music(0.8, 12), slow(0.8, 15), { type: 'fade-out', start: 14, length: 1 }]
  const plan = { ...planned(parts, finish), duration: 15 }
  const whole = await prepareSound(plan, loud()).read(0, 15)
  const clip = prepareSound(plan, loud())
  // Also out of order, and at the same time.
  const stretches = [[7.3, 8.1], [0, 0.5], [13.9, 15], [8.1, 8.2]] as const
  const read = await Promise.all(stretches.map(([start, end]) => clip.read(start, end)))
  stretches.forEach(([start, end], i) => {
    const [a, b] = [Math.round(start * RATE), Math.round(end * RATE)]
    expect(read[i]!.left.length).toBe(b - a)
    const off = read[i]!.left.reduce((most, one, k) => Math.max(most, Math.abs(one - whole.left[a + k]!)), 0)
    expect(off).toBeLessThan(1e-6)
  })
})

test('a stretch reads only the files it needs', async () => {
  const asked: [number, number][] = []
  const clip = prepareSound(planned([from(100), from(100, [], { start: 500 })]),
    reader({ rec: [tone(440), 1000] }, asked))
  await clip.read(150, 150.5)
  const seconds = asked.reduce((sum, [start, end]) => sum + end - start, 0)
  expect(seconds).toBeLessThan(10)
  expect(Math.min(...asked.map(([start]) => start))).toBeGreaterThan(540)
})

test('cuts follow each other exactly, and hear nothing from outside the cut', async () => {
  const clip = prepareSound(
    planned([from(1, [], { start: 3 }), from(0.5, [], { start: 7, duration: 0.75 }), from(1)]),
    reader({ rec: [(t) => t / 10, 20] }))
  const { left } = await clip.read(0, 2.75)
  const at = (seconds: number) => left[Math.round(seconds * RATE)]!
  expect(at(0)).toBeCloseTo(0.3)
  expect(at(0.9999)).toBeCloseTo(0.4, 3)
  expect(at(1)).toBeCloseTo(0.7)
  expect(at(1.4999)).toBeCloseTo(0.75, 3)
  expect(at(1.5)).toBe(0)
  expect(at(1.7499)).toBe(0)
  expect(at(1.75)).toBe(0)
  expect(at(2.7499)).toBeCloseTo(0.1, 3)
})

test('music plays once from the beginning, also over silence', async () => {
  const files = { rec: [tone(440), 60], song: [tone(200, 0.8), 1] } as Record<string, [Made, number]>
  for (const mediaId of [null, 'rec']) {
    const changes: SoundChange[] = mediaId ? [{ type: 'mute' }, music(0.5, 2)] : [music(0.5, 2)]
    const { left } = await prepareSound(planned([from(2, changes, { mediaId })]), reader(files)).read(0, 2)
    expect(measureTone(left.subarray(0, 48000), 200).level).toBeCloseTo(0.4, 3)
    expect(measureTone(left.subarray(0, 48000), 440).level).toBeLessThan(0.001)
    expect(peak({ left: left.subarray(48100), right: left.subarray(48100) })).toBe(0)
  }
})

test('mute after music removes both', async () => {
  const files = reader({ rec: [tone(440), 60], song: [tone(200), 60] })
  const sound = await prepareSound(planned([from(2)], [music(0.5, 2), { type: 'mute' }]), files).read(0, 2)
  expect(peak(sound)).toBe(0)
})

test('music is added as it is when nothing is too loud', async () => {
  const files = reader({ rec: [tone(440, 0.4), 60], song: [tone(200, 0.8), 60] })
  const { left } = await prepareSound(planned([from(1)], [music(0.5, 1)]), files).read(0, 1)
  expect(measureTone(left, 440).level).toBeCloseTo(0.4, 4)
  expect(measureTone(left, 200).level).toBeCloseTo(0.4, 4)
})

test('peaks are held back at 0.97 in a mix, and at 0.95 when made louder', async () => {
  const files = reader({ rec: [noise(1), 60], song: [tone(200, 1), 60] })
  const mixed = await prepareSound(planned([from(3)], [music(1, 3)]), files).read(0, 3)
  expect(peak(mixed)).toBeLessThanOrEqual(0.970001)
  expect(peak(mixed)).toBeGreaterThan(0.9)
  const louder = await prepareSound(
    planned([from(3, [{ type: 'volume', amount: 10 }])]), reader({ rec: [tone(300, 0.5), 60] })).read(0, 3)
  expect(peak(louder)).toBeLessThanOrEqual(0.950001)
  // Held back evenly, not cut off, so it is still a clean tone.
  const { level, rest } = measureTone(louder.left.subarray(4800, 100800), 300)
  expect(level).toBeGreaterThan(0.9)
  expect(rest).toBeLessThan(0.02)
})

test('a short loud moment leaves the sound around it alone', async () => {
  const { left } = await prepareSound(
    planned([from(2, [{ type: 'volume', amount: 2 }])]), reader({ rec: [click, 60] })).read(0, 2)
  expect(measureTone(left.subarray(0, 47000), 440).level).toBeCloseTo(0.8, 3)
  expect(measureTone(left.subarray(51000, 95000), 440).level).toBeCloseTo(0.8, 3)
})

test('quieter, and fading out in a straight line', async () => {
  const { left } = await prepareSound(
    planned([from(3, [{ type: 'volume', amount: 0.5 }])], [{ type: 'fade-out', start: 2, length: 0.8 }]),
    reader({ rec: [() => 0.6, 60] })).read(0, 3)
  const at = (seconds: number) => left[Math.round(seconds * RATE)]!
  expect(at(1.9)).toBeCloseTo(0.3, 5)
  expect(at(2.2)).toBeCloseTo(0.225, 4)
  expect(at(2.6)).toBeCloseTo(0.075, 4)
  expect(at(2.8)).toBeCloseTo(0, 5)
  expect(at(2.99)).toBe(0)
})

test('noise removal is skipped, and says so when there was something to hear', async () => {
  const files = reader({ rec: [tone(440), 60] })
  const denoise: SoundChange = { type: 'denoise', mode: 'gentle' }
  const clip = prepareSound(planned([from(1, [denoise])]), files)
  expect(clip.skipsDenoise).toBe(true)
  expect(measureTone((await clip.read(0, 1)).left, 440).level).toBeCloseTo(0.5, 3)
  expect(prepareSound(planned([from(1)]), files).skipsDenoise).toBe(false)
  expect(prepareSound(planned([from(1, [{ type: 'mute' }, denoise])]), files).skipsDenoise).toBe(false)
})

test('a file that fails once can be read again', async () => {
  const files = reader({ rec: [tone(440), 60] })
  let fail = true
  const clip = prepareSound(planned([from(1)]), (...asked) => {
    if (!fail) return files(...asked)
    fail = false
    return Promise.reject(new Error('gone'))
  })
  await expect(clip.read(0, 1)).rejects.toThrow('gone')
  expect(measureTone((await clip.read(0, 1)).left, 440).level).toBeCloseTo(0.5, 3)
})

test('slow motion for a part leaves the sound before and after it as it is', async () => {
  const files = { rec: [(t: number) => 0.5 * Math.sin(2 * Math.PI * (t < 1 ? 300 : t < 2 ? 500 : 700) * t), 3] as [Made, number] }
  const partly: SoundChange = { type: 'slow', factor: 0.5, length: 4, part: { start: 1, end: 2 } }
  const { left } = await prepareSound(planned([from(3, [partly], { duration: 4 })]), reader(files)).read(0, 4)
  expect(left.length).toBe(4 * RATE)
  for (const [at, pitch] of [[0.4, 300], [1.4, 500], [2.4, 500], [3.4, 700]] as const) {
    const { level, rest } = measureTone(left.subarray(at * RATE, at * RATE + 4800), pitch)
    expect(level, `at ${at}`).toBeGreaterThan(5 * rest)
  }
})

/** The left side of three seconds, changed from 1 s to 2 s. */
const during = async (change: SoundChange, made: Made = tone(440), more: SoundChange[] = []) =>
  (await prepareSound(planned([from(3, [change, ...more])]),
    reader({ rec: [made, 3], song: [tone(200, 0.3), 60] })).read(0, 3)).left
const part = { start: 1, end: 2 }
const MOMENT = RATE / 1000
const flat: Made = () => 0.4

test('a mute or volume for a part of the time is exact, and the rest stays as it is', async () => {
  const plain = await during({ type: 'volume', amount: 1 }, noise(0.8))
  for (const change of [{ type: 'mute', part }, { type: 'volume', amount: 0.5, part },
    { type: 'volume', amount: 10, part }] satisfies SoundChange[]) {
    const left = await during(change, noise(0.8))
    const changed = Array.from(left.keys()).filter((i) => left[i] !== plain[i])
    expect(Math.abs(changed[0]! - RATE)).toBeLessThanOrEqual(MOMENT)
    expect(Math.abs(changed.at(-1)! - 2 * RATE)).toBeLessThanOrEqual(MOMENT)
    const inside = left.subarray(RATE, 2 * RATE)
    if (change.type === 'mute') expect(peak({ left: inside, right: inside })).toBe(0)
    else expect(peak({ left: inside, right: inside })).toBeLessThanOrEqual(0.950001)
  }
})

test('it changes over a millisecond, so nothing clicks, and mutes in a row leave no gap', async () => {
  for (const change of [{ type: 'mute', part }, { type: 'volume', amount: 2, part }] satisfies SoundChange[]) {
    const left = await during(change, flat)
    // Halfway, just before a muted time or at the edge of a louder one.
    expect(change.type === 'mute' ? left[RATE - MOMENT / 2] : left[RATE]).toBeCloseTo(change.type === 'mute' ? 0.2 : 0.6, 4)
    const steepest = left.reduce((most, one, i) => Math.max(most, Math.abs(one - left[Math.max(0, i - 1)]!)), 0)
    expect(steepest).toBeLessThan(0.4 / MOMENT * 1.01)
  }
  const left = await during({ type: 'mute', part: { start: 0, end: 1 } }, flat,
    [{ type: 'mute', part: { start: 1, end: 3 } }])
  expect(peak({ left, right: left })).toBe(0)
})

test('volumes in a row hardly overlap', async () => {
  const left = await during({ type: 'volume', amount: 2, part: { start: 0, end: 1 } }, flat,
    [{ type: 'volume', amount: 2, part: { start: 1, end: 3 } }])
  expect(peak({ left, right: left })).toBeLessThan(0.91)
})

test('music after a mute for a part of the time is heard in full', async () => {
  const left = await during({ type: 'mute', part }, tone(440, 0.4), [music(1, 3)])
  expect(measureTone(left.subarray(RATE, 2 * RATE), 200).level).toBeCloseTo(0.3, 3)
  expect(measureTone(left.subarray(RATE, 2 * RATE), 440).level).toBeLessThan(0.001)
  expect(measureTone(left.subarray(0, RATE - MOMENT), 440).level).toBeCloseTo(0.4, 3)
})

test('any stretch of sound with changed parts is the same as that part of the whole', async () => {
  const plan = planned([from(4, [{ type: 'volume', amount: 4, part: { start: 0.5, end: 2.2 } },
    { type: 'mute', part: { start: 1, end: 1.3 } }, slow(0.8, 5)], { duration: 5 })])
  const whole = await prepareSound(plan, loud()).read(0, 5)
  const clip = prepareSound(plan, loud())
  for (const [start, end] of [[2.6, 2.9], [0.6, 0.7], [1.2, 1.3], [4, 5]] as const) {
    const { left } = await clip.read(start, end)
    const at = Math.round(start * RATE)
    expect(left.reduce((most, one, k) => Math.max(most, Math.abs(one - whole.left[at + k]!)), 0)).toBeLessThan(1e-6)
  }
})
