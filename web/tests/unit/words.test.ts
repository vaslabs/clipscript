import { expect, test } from 'vitest'
import { fullTime, lengthText, seconds, shortTime, sizeText, typedTime } from '../../src/ui/words.ts'

test.each([
  ['3109', 1869], ['31:09', 1869], ['31:09.5', 1869.5], ['3109,5', 1869.5], ['1:02:03', 3723],
  ['10203', 3723], ['109', 69], ['75', 75], ['9', 9], ['3199', null], ['soon', null], ['', null],
])('%s is a time a person may type', (typed, expected) => {
  expect(typedTime(typed)).toBe(expected)
})

test('clocks and sizes keep a steady shape', () => {
  expect(fullTime(1872)).toBe('31:12.000')
  expect([shortTime(25.416), shortTime(59.96), shortTime(1872)]).toEqual(['00:25.4', '01:00', '31:12'])
  expect(fullTime(1874.9)).toBe('31:14.900')
  expect([sizeText(545e6), sizeText(3.21e9), sizeText(12)]).toEqual(['545 MB', '3.2 GB', '1 kB'])
})

test('lengths of a minute or more say the minutes', () => {
  expect([6.5, 59.96, 60, 475, 3600].map(seconds)).toEqual(['6.5 s', '1 min', '1 min', '7 min 55 s', '60 min'])
})

test('a length is shown to the nearest millisecond, not rounded down', () => {
  expect([13.299999, 13.2996, 13.2994, 59.9999, 0].map(lengthText))
    .toEqual(['00:13.3', '00:13.3', '00:13.299', '01:00', '00:00'])
})
