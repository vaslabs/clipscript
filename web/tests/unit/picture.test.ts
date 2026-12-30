import { expect, test } from 'vitest'
import {
  type Box, cropBox, cropsDiffer, drawnBox, evenSize, type Grip, hasShape, isWhole, movedBox, ratioOf, resizedBox,
  shapedBox, SHAPES, type Shares, sharesOf, type Size, sizeBefore, SMALLEST_CROP, typedShares, WHOLE_PICTURE,
} from '../../src/model/picture.ts'
import type { Effect, Media, Part } from '../../src/model/project.ts'
import { randomNumbers } from '../reference/random.ts'
import { match, part, projectWith } from './samples.ts'

const shares = (left: number, top: number, width: number, height: number): Shares => ({ left, top, width, height })
const HD: Size = { width: 1920, height: 1080 }
const SIZES: Size[] = [HD, { width: 1366, height: 768 }, { width: 1080, height: 1920 }, { width: 320, height: 180 },
  { width: 322, height: 182 }, { width: 3440, height: 1440 }, { width: 162, height: 146 }, { width: 854, height: 480 }]

// As in tests/test_clj_crop.py.
test.each<[string, Size, Shares, number[]]>([
  ['plain', HD, shares(0.25, 0.1, 0.5, 0.8), [480, 108, 960, 864]],
  ['a taskbar', HD, shares(0, 0, 1, 0.96), [0, 0, 1920, 1036]],
  ['a third', HD, shares(0.3333, 0, 0.3333, 1), [640, 0, 640, 1080]],
  ['uneven', { width: 1366, height: 768 }, shares(0.1, 0.2, 0.45, 0.55), [136, 154, 614, 422]],
  ['nearly half', { width: 320, height: 180 }, shares(0.253, 0.253, 0.503, 0.503), [80, 46, 160, 90]],
  ['halfway', { width: 320, height: 180 }, shares(0.209375, 0, 0.5, 1), [68, 0, 160, 180]],
  ['pushed left', { width: 320, height: 180 }, shares(0.496875, 0, 0.503125, 1), [158, 0, 162, 180]],
  ['pushed up', { width: 322, height: 182 }, shares(0.6, 0.5, 0.4, 0.5), [194, 90, 128, 92]],
  ['odd', { width: 321, height: 181 }, shares(0.25, 0.1, 0.5, 0.8), [80, 18, 160, 144]],
  ['a phone', { width: 180, height: 320 }, shares(0.1, 0.5, 0.8, 0.25), [18, 160, 144, 80]],
])('the pixels of %s are those of the command line', (_, size, crop, [x, y, width, height]) => {
  expect(cropBox(crop, evenSize(size))).toEqual({ x, y, width, height })
})

const inside = ({ x, y, width, height }: Box, size: Size) => x >= 0 && y >= 0 && x + width <= size.width
  && y + height <= size.height && Math.min(width, height) >= SMALLEST_CROP
  && [x, y, width, height].every((one) => one % 2 === 0)

function randomBox(random: () => number, size: Size): Box {
  const even = (most: number) => 2 * Math.floor(random() * (most / 2 + 1))
  const [width, height] = [64 + even(size.width - 64), 64 + even(size.height - 64)]
  return { x: even(size.width - width), y: even(size.height - height), width, height }
}

test('every part has shares that give exactly its pixels, and stay inside', () => {
  const random = randomNumbers(1)
  for (const size of SIZES) {
    for (let i = 0; i < 3000; i++) {
      const box = randomBox(random, size)
      const found = sharesOf(box, size)
      expect(cropBox(found, size)).toEqual(box)
      expect(Math.max(found.left + found.width, found.top + found.height)).toBeLessThanOrEqual(1 + 1e-9)
    }
  }
  expect(sharesOf({ x: 640, y: 0, width: 640, height: 1080 }, HD)).toEqual(shares(0.333, 0, 0.333, 1))
  expect(sharesOf({ x: 0, y: 0, ...HD }, HD)).toEqual(WHOLE_PICTURE)
})

test('numbers that round past the edge are held back', () => {
  const crop = shares(0.3333335, 0, 0.6666665, 1)
  expect(cropBox(crop, HD)).toEqual({ x: 640, y: 0, width: 1280, height: 1080 })
})

const GRIPS: Grip[] = [-1, 0, 1].flatMap((down) => [-1, 0, 1].map((across) => ({ across, down }) as Grip))
  .filter(({ across, down }) => across || down)

test('whatever is dragged, the part stays inside and large enough, and a locked shape stays', () => {
  const random = randomNumbers(2)
  for (const size of SIZES) {
    for (let i = 0; i < 4000; i++) {
      const [x, y] = [(random() - 0.5) * 2 * size.width, (random() - 0.5) * 2 * size.height]
      const box = randomBox(random, size)
      expect(inside(movedBox(box, x, y, size), size)).toBe(true)
      const ratio = ratioOf(SHAPES[Math.floor(random() * SHAPES.length)]!, size)
      const start = ratio === null ? box : shapedBox(box, ratio, size)
      expect(inside(start, size)).toBe(true)
      const grip = GRIPS[Math.floor(random() * 8)]!
      const next = resizedBox(start, grip, x, y, size, ratio)
      const drawn = drawnBox({ x: random() * size.width, y: random() * size.height }, x, y, size, ratio)
      for (const one of [next, drawn]) {
        expect(inside(one, size), JSON.stringify({ size, ratio, box, start, grip, x, y, one })).toBe(true)
        if (ratio !== null) expect(hasShape(one, ratio)).toBe(true)
      }
      // What isn't held stays where it is.
      if (grip.across === 1) expect(next.x).toBe(start.x)
      if (grip.across === -1) expect(next.x + next.width).toBe(start.x + start.width)
      if (grip.down === 1) expect(next.y).toBe(start.y)
      if (grip.down === -1) expect(next.y + next.height).toBe(start.y + start.height)
    }
  }
})

test('sides and corners follow the mouse', () => {
  const box = { x: 480, y: 108, width: 960, height: 864 }
  expect(resizedBox(box, { across: 1, down: 0 }, 101, 50, HD, null)).toEqual({ ...box, width: 1062 })
  expect(resizedBox(box, { across: -1, down: -1 }, -100, 20, HD, null)).toEqual({ x: 380, y: 128, width: 1060, height: 844 })
  const square = { x: 480, y: 200, width: 400, height: 400 }
  expect(resizedBox(square, { across: 1, down: 1 }, 100, 100, HD, 1)).toEqual({ x: 480, y: 200, width: 500, height: 500 })
  // The corner goes to the place nearest to the mouse.
  expect(resizedBox(square, { across: 1, down: 1 }, 100, 0, HD, 1)).toEqual({ x: 480, y: 200, width: 450, height: 450 })
  expect(resizedBox(square, { across: 1, down: 1 }, -100, 0, HD, 1)).toEqual({ x: 480, y: 200, width: 350, height: 350 })
  expect(resizedBox(square, { across: -1, down: -1 }, 0, 100, HD, 1)).toEqual({ x: 530, y: 250, width: 350, height: 350 })
  // A new frame reaches as far as the mouse did.
  expect(drawnBox({ x: 100, y: 100 }, 400, 200, HD, 1)).toEqual({ x: 100, y: 100, width: 400, height: 400 })
  // The other side grows on both ends.
  expect(resizedBox(square, { across: 1, down: 0 }, 100, 0, HD, 1)).toEqual({ x: 480, y: 150, width: 500, height: 500 })
})

test('a shape is the largest in the middle of what was framed', () => {
  const whole = { x: 0, y: 0, ...HD }
  expect(shapedBox(whole, 9 / 16, HD)).toEqual({ x: 656, y: 0, width: 608, height: 1080 })
  expect(shapedBox(whole, 1, HD)).toEqual({ x: 420, y: 0, width: 1080, height: 1080 })
  expect(shapedBox(whole, ratioOf('original', HD)!, HD)).toEqual(whole)
  expect(shapedBox({ x: 0, y: 0, width: 640, height: 1036 }, 1, HD)).toEqual({ x: 0, y: 198, width: 640, height: 640 })
})

test('a typed number counts, and the others make room for it', () => {
  expect(typedShares(WHOLE_PICTURE, 'left', 0.6, HD, null)).toEqual(shares(0.6, 0, 0.4, 1))
  expect(typedShares(shares(0.6, 0, 0.4, 1), 'width', 0.5, HD, null)).toEqual(shares(0.5, 0, 0.5, 1))
  expect(typedShares(shares(0.1, 0.1, 0.4, 0.4), 'top', 0.3, HD, null)).toEqual(shares(0.1, 0.3, 0.4, 0.4))
  const square = sharesOf({ x: 0, y: 0, width: 1080, height: 1080 }, HD)
  expect(cropBox(typedShares(square, 'height', 0.5, HD, 1), HD)).toEqual({ x: 0, y: 0, width: 540, height: 540 })
  expect(cropBox(typedShares(square, 'left', 0.5, HD, 1), HD)).toEqual({ x: 960, y: 0, width: 960, height: 960 })
  expect(cropBox(typedShares(square, 'top', 0.5, HD, 1), HD)).toEqual({ x: 0, y: 540, width: 540, height: 540 })
})

const crop = (id: string, ...all: [number, number, number, number]): Effect => ({ id, type: 'crop', ...shares(...all) })
const phone: Media = { ...match, id: 'phone', name: 'phone.mp4', width: 1080, height: 1920 }
const clipOf = (...parts: Part[]) => projectWith([{ id: 'c', name: 'C', parts, finish: [crop('w', 0, 0, 1, 1)] }], [match, phone])

test('each effect gets the size that the ones before it leave, and the clip that of its first cut', () => {
  const project = clipOf(part('p', 1, 5, [crop('a', 0, 0, 0.5, 0.5), crop('b', 0, 0, 0.5, 1), { id: 'v', type: 'vertical', fit: 'blur' },
    crop('d', 0, 0, 1, 0.5)]), part('q', 1, 5))
  const at = (id: string, partId?: string) => sizeBefore(project, { clipId: 'c', ...(partId && { partId }) }, id)
  expect(at('a', 'p')).toEqual(HD)
  expect(at('b', 'p')).toEqual({ width: 960, height: 540 })
  expect(at('d', 'p')).toEqual({ width: 1080, height: 1920 })
  expect(at('w')).toEqual({ width: 1080, height: 960 })
  expect(at('gone')).toBeNull()
  const unknown = { ...project, media: [{ ...match, width: 0 }] }
  expect(sizeBefore(unknown, { clipId: 'c', partId: 'p' }, 'b')).toBeNull()
})

const differs = (...parts: Part[]) => cropsDiffer(clipOf(...parts).clips[0]!, [match, phone])

test('crops of other shapes are noticed, and nothing else', () => {
  const table = crop('a', 0, 0, 0.3333, 1)
  const vertical: Effect = { id: 'v', type: 'vertical', fit: 'center' }
  expect(differs(part('p', 1, 2, [table]), part('q', 1, 2))).toBe(true)
  expect(differs(part('p', 1, 2), part('q', 1, 2, [table]))).toBe(true)
  expect(differs(part('p', 1, 2, [table]))).toBe(false)
  expect(differs(part('p', 1, 2, [table]), part('q', 1, 2, [crop('b', 0.3, 0, 0.3333, 1)]))).toBe(false)
  expect(differs(part('p', 1, 2, [table, vertical]), part('q', 1, 2, [vertical]))).toBe(false)
  // Half as large, but alike.
  expect(differs(part('p', 1, 2), part('q', 1, 2, [crop('b', 0.3, 0, 0.5, 0.5)]))).toBe(false)
  // Without any crop, that is about the recordings.
  expect(differs(part('p', 1, 2), { ...part('q', 1, 2), mediaId: 'phone' })).toBe(false)
  expect(isWhole(WHOLE_PICTURE)).toBe(true)
})
