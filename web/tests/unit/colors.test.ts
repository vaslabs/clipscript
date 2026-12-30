import { expect, test } from 'vitest'
import { sizeOfI420, toI420 } from '../../src/render/colors.ts'

/** The numbers for a picture of 4x2 pixels, the left half of one color and the right of another. */
function converted(left: number[], right: number[]): number[] {
  const row = [...left, 255, ...left, 255, ...right, 255, ...right, 255]
  const to = new Uint8Array(sizeOfI420(4, 2))
  toI420(new Uint8ClampedArray([...row, ...row]), 4, 2, to)
  return [...to]
}

// Known values of BT.709 in limited range, as in the color bars of HD television.
test.each([
  ['black', [0, 0, 0], [16, 128, 128]],
  ['white', [255, 255, 255], [235, 128, 128]],
  ['red', [255, 0, 0], [63, 102, 240]],
  ['green', [0, 255, 0], [173, 42, 26]],
  ['blue', [0, 0, 255], [32, 240, 118]],
  ['yellow', [255, 255, 0], [219, 16, 138]],
  ['grey', [128, 128, 128], [126, 128, 128]],
])('%s is stored as in other HD videos', (_name, color, [light, blue, red]) => {
  expect(converted(color, [0, 0, 0])).toEqual([
    light, light, 16, 16, light, light, 16, 16, blue, 128, red, 128,
  ])
})

test('four pixels share the average of their colors', () => {
  const to = new Uint8Array(6)
  toI420(new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]), 2, 2, to)
  expect([...to]).toEqual([63, 16, 16, 16, 122, 156])
})
