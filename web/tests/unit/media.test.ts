import { expect, test } from 'vitest'
import { joinSound } from '../../src/media/source.ts'
import { GRID, measureTone, readNumber } from '../media.ts'

/** A tone cut into pieces of 1024, as AAC is, each with its time rounded to a millisecond. */
function pieces(from: number, count: number) {
  return Array.from({ length: count }, (_piece, i) => {
    const first = (from + i) * 1024
    const data = Float32Array.from({ length: 1024 }, (_value, n) => sample(first + n))
    return { timestamp: Math.round((first / 48000) * 1000) / 1000, channels: [data] }
  })
}
const sample = (n: number) => 0.5 * Math.sin((2 * Math.PI * 440 * n) / 48000)

test('sound stays unbroken although recordings round its times', () => {
  const [joined] = joinSound(pieces(0, 100), { start: 0.5, length: 48000, rate: 48000, channels: 1 })
  const tone = measureTone(joined!, 440)
  expect(tone.level).toBeCloseTo(0.5, 3)
  expect(tone.rest).toBeLessThan(0.0001)
})

test('a real gap in the sound stays silent', () => {
  const [joined] = joinSound([...pieces(0, 10), ...pieces(20, 10)], {
    start: 0,
    length: 30 * 1024,
    rate: 48000,
    channels: 1,
  })
  expect(joined!.subarray(10 * 1024 + 48, 20 * 1024 - 48).every((value) => value === 0)).toBe(true)
  expect(joined![22 * 1024]).not.toBe(0)
})

/** Every sample says where it belongs, in numbers that a sound can hold exactly. */
const mark = (n: number) => n % 1_000_000 + 1

/** Pieces of 1024 as an MKV stores them, from one a long way into the file. `late` is a gap before it. */
function stored(from: number, count: number, rate: number, late = 0) {
  return Array.from({ length: count }, (_piece, i) => ({
    timestamp: Math.round(((from + i) * 1024 / rate + late) * 1000) / 1000,
    channels: [Float32Array.from({ length: 1024 }, (_value, n) => mark((from + i) * 1024 + n))],
  }))
}

test.each([48000, 44100])('at %i Hz, sound read from any piece on comes out at the same places', (rate) => {
  for (const from of [0, 1, 2, 3, 100, 187, 1000, 5001, 130_001]) {
    const start = Math.floor(from * 1024 / rate) + 1
    const first = Math.floor((start * rate) / 1024)
    const [joined] = joinSound(stored(first - 4, 200, rate),
      { start, length: rate, rate, channels: 1, grid: 0 })
    expect(joined![0]).toBe(mark(start * rate))
    expect(joined![rate - 1]).toBe(mark(start * rate + rate - 1))
  }
})

test.each([48000, 44100])('at %i Hz, a real gap keeps its length, and what follows its place', (rate) => {
  // Not a whole number of pieces, so everything after it is off the grid.
  const gap = 0.1607
  const before = stored(0, 50, rate)
  const after = stored(50, 600, rate, gap)
  const read = (some: typeof before, start: number) =>
    joinSound(some, { start, length: rate, rate, channels: 1, grid: 0 })[0]!
  const whole = read([...before, ...after], 1)
  const end = 50 * 1024 - rate
  expect(whole[end - 1]).toBe(50 * 1024)
  const silent = whole.subarray(end).findIndex((one) => one !== 0)
  expect(Math.abs(silent - gap * rate)).toBeLessThan(0.0011 * rate)
  expect(whole.subarray(end, end + silent).every((one) => one === 0)).toBe(true)
  // However much of it is read, the sound after the gap is at the same place, to a sample.
  const places = [0, 1, 2, 3, 77, 149].map((skipped) => 5 * rate - read(after.slice(skipped), 5)[0]!)
  expect(Math.max(...places) - Math.min(...places)).toBeLessThanOrEqual(1)
})

test('a blend of two frames is not read as a number', () => {
  const squares = Array.from({ length: GRID.width * GRID.height }, () => 128)
  expect(() => readNumber(squares)).toThrow('unreadable')
})
