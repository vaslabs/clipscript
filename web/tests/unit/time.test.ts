import { describe, expect, test } from 'vitest'
import {
  clipLength, firstFrameFrom, floorToMillisecond, formatTime, frameAt, frameTime, joinedLength,
  parseTime,
} from '../../src/model/time.ts'
import { goal, part, projectWith } from './samples.ts'

test.each([
  [0, '00:00'], [62.5, '01:02.5'], [1869, '31:09'], [1874.9, '31:14.9'], [3903, '65:03'],
  [59.9999, '00:59.999'], [0.29, '00:00.29'], [1.0019999999, '00:01.002'], [7200.05, '120:00.05'],
])('%d is written %s', (seconds, written) => {
  expect(formatTime(seconds)).toBe(written)
})

test('times are rounded down to the millisecond, but not by floating point noise', () => {
  expect(floorToMillisecond(1.0339)).toBe(1.033)
  expect(floorToMillisecond(0.29)).toBe(0.29)
  expect(floorToMillisecond(1.1 + 2.2)).toBe(3.3)
})

test.each([
  ['31:09', 1869], ['1:02:03.5', 3723.5], ['75.2', 75.2], [' 65:03 ', 3903], ['0:5', 5],
  ['1:02,5', 62.5], ['.5', 0.5], ['7', 7], ['1:75', null], ['1:60:00', null], ['', null],
  ['abc', null], ['1:2:3:4', null], ['-5', null], ['1e3', null], ['1:', null], ['.', null],
  ['9'.repeat(400), null],
])('typing %j means %j', (typed, seconds) => {
  expect(parseTime(typed)).toBe(seconds)
})

describe.each([[30, 1], [60, 1], [30000, 1001], [24000, 1001]] as [number, number][])(
  'frames at %d/%d', (...fps) => {
    test('survive being rounded down and written', () => {
      for (let n = 0; n < 200_000; n += 37) {
        const written = parseTime(formatTime(frameTime(n, fps)))!
        // Python takes the first frame at or after a time.
        if (firstFrameFrom(written, fps) !== n || frameAt(written, fps) !== n) {
          expect.fail(`frame ${n} became ${firstFrameFrom(written, fps)}`)
        }
      }
    })
    test('a moment inside a frame belongs to it', () => {
      expect(frameAt(frameTime(10, fps) + 0.005, fps)).toBe(10)
      expect(firstFrameFrom(frameTime(10, fps) + 0.005, fps)).toBe(11)
    })
  })

test('a clip is as long as it is watched', () => {
  expect(joinedLength(goal(), 'goal')).toBeCloseTo(9.9, 6)
  const slowed = goal()
  slowed.clips[0]!.finish.push({ id: 's2', type: 'slow', factor: 0.5 })
  expect(joinedLength(slowed, 'goal')).toBeCloseTo(9.9, 6)
  expect(clipLength(slowed, 'goal')).toBeCloseTo(19.8, 6)
  expect(clipLength(projectWith([{ id: 'c', name: '', parts: [], finish: [] }]), 'c')).toBe(0)
  expect(clipLength(projectWith([{
    id: 'c', name: '', parts: [part('p', 1.0009, 2.0001)], finish: [],
  }]), 'c')).toBe(1)
})
