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

test('a blend of two frames is not read as a number', () => {
  const squares = Array.from({ length: GRID.width * GRID.height }, () => 128)
  expect(() => readNumber(squares)).toThrow('unreadable')
})
