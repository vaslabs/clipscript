/**
 * How large the picture is after each effect, and which part of it a crop keeps. The pixels are
 * those of `crop` in advanced/video.py. Below that is what a frame on the picture can do.
 */
import type { Clip, Effect, Id, Media, Part, Project } from './project.ts'
import { tidyNumber } from './time.ts'

export type Size = { width: number; height: number }
export type Box = { x: number; y: number; width: number; height: number }
/** A part of the picture, each from 0 to 1. */
export type Shares = { left: number; top: number; width: number; height: number }

/** Pixels, each way. */
export const SMALLEST_CROP = 64
export const VERTICAL: Size = { width: 1080, height: 1920 }
export const WHOLE_PICTURE: Shares = { left: 0, top: 0, width: 1, height: 1 }

/** The nearest even number of pixels, and halfway goes up. The order of the sums matters. */
function pixels(share: number, whole: number): number {
  return 2 * Math.floor(share * whole / 2 + 0.5)
}

/** As a script has them. Rounding must not make them go past the edge. */
export function cropShares({ left, top, width, height }: Shares): Shares {
  const [w, h] = [tidyNumber(width), tidyNumber(height)]
  return { left: Math.min(tidyNumber(left), tidyNumber(1 - w)), top: Math.min(tidyNumber(top), tidyNumber(1 - h)),
    width: w, height: h }
}

export function cropBox(crop: Shares, size: Size): Box {
  const shares = cropShares(crop)
  const [width, height] = [pixels(shares.width, size.width), pixels(shares.height, size.height)]
  return {
    x: Math.min(pixels(shares.left, size.width), size.width - width),
    y: Math.min(pixels(shares.top, size.height), size.height - height), width, height,
  }
}

/** Why the command line would refuse a crop of a picture of this size, or null. */
export function cropProblem(crop: Shares, size: Size): string | null {
  const { width, height } = cropBox(crop, size)
  return Math.min(width, height) >= SMALLEST_CROP ? null
    : `only ${width}×${height} pixels are left, and it has to be at least ${SMALLEST_CROP}×${SMALLEST_CROP}`
}

/** A crop that takes something away. */
export const isCropping = (effect: Effect): effect is Extract<Effect, { type: 'crop' }> =>
  effect.type === 'crop' && !isWhole(effect)
export const isWhole = ({ left, top, width, height }: Shares) =>
  left === 0 && top === 0 && width === 1 && height === 1

// Sizes. They are null as long as the recording's isn't known.

const down = (side: number) => Math.max(2, Math.floor(side / 2) * 2)
/** A recording's size as the command line uses it. An odd last row or column is left out. */
export const evenSize = ({ width, height }: Size): Size => ({ width: down(width), height: down(height) })

function sizeOf(part: Part, media: readonly Media[]): Size | null {
  const { width, height } = media.find((one) => one.id === part.mediaId) ?? {}
  return width && height ? evenSize({ width, height }) : null
}

function after(size: Size | null, effects: readonly Effect[]): Size | null {
  for (const effect of effects) {
    if (effect.type === 'vertical') size = VERTICAL
    else if (effect.type === 'crop' && size) {
      const { width, height } = cropBox(effect, size)
      size = { width, height }
    }
  }
  return size
}

const sizeOfCut = (part: Part, media: readonly Media[]) => after(sizeOf(part, media), part.effects)

/** The size that each effect of a list gets. */
export function sizesThrough(clip: Clip, part: Part | undefined, media: readonly Media[]): (Size | null)[] {
  // The first cut sets the size of the joined ones.
  const start = part ? sizeOf(part, media) : clip.parts[0] ? sizeOfCut(clip.parts[0], media) : null
  const effects = part?.effects ?? clip.finish
  return effects.map((_, i) => after(start, effects.slice(0, i)))
}

export function sizeBefore({ clips, media }: Project, place: { clipId: Id; partId?: Id }, effectId: Id): Size | null {
  const clip = clips.find((one) => one.id === place.clipId)
  const part = clip?.parts.find((one) => one.id === place.partId)
  if (!clip || place.partId && !part) return null
  const index = (part?.effects ?? clip.finish).findIndex((one) => one.id === effectId)
  return sizesThrough(clip, part, media)[index] ?? null
}

/** Whether crops gave the cuts different shapes, so that some get black bars. */
export function cropsDiffer({ parts }: Clip, media: readonly Media[]): boolean {
  if (!parts.some((part) => part.effects.some(({ type }) => type === 'crop'))) return false
  return shapesDiffer(parts.map((part) => sizeOfCut(part, media)))
}

function shapesDiffer([first, ...others]: (Size | null)[]): boolean {
  return others.some((one) => {
    if (!first || !one) return false
    const scale = Math.min(first.width / one.width, first.height / one.height)
    // Even sizes are never exactly alike.
    return first.width - one.width * scale > 2 || first.height - one.height * scale > 2
  })
}

/** Whether these crops keep the same part if every cut has them, instead of the whole clip. */
export function cutsCanTake({ parts }: Clip, crops: readonly Shares[], media: readonly Media[]): boolean {
  const sizes = parts.map((part) => sizeOfCut(part, media))
  if (sizes.includes(null))
    return parts.every(({ mediaId, effects }) => mediaId === parts[0]!.mediaId && !effects.some(isCropping))
  return !shapesDiffer(sizes) && sizes.every((size) => crops.every((crop) => {
    if (cropProblem(crop, size!)) return false
    size = cropBox(crop, size!)
    return true
  }))
}

export type Fit = Extract<Effect, { type: 'vertical' }>['fit']
/** What is known of a picture without its recording: it is this size once it was made vertical. */
export type Shaped = { fit: Fit; size: Size } | null

/** The shape after some effects, following those of `from`. */
export function shapeAfter(effects: readonly Effect[], from: Shaped = null): Shaped {
  return effects.reduce<Shaped>((now, effect) => effect.type === 'vertical' ? { fit: effect.fit, size: VERTICAL }
    : now && isCropping(effect) ? { ...now, size: cropBox(effect, now.size) } : now, from)
}
export const isUpright = ({ size }: NonNullable<Shaped>) => hasShape(size, VERTICAL.width / VERTICAL.height)

/** How many effects belong to a crop of a vertical picture. On another picture it would keep another part. */
export const cropsOfVertical = (effects: readonly Effect[], vertical = false): number =>
  effects.findLastIndex((one, i) => isCropping(one)
    && (vertical || effects.slice(0, i).some(({ type }) => type === 'vertical'))) + 1

// The frame

export type ShapeName = 'free' | 'original' | '9:16' | '1:1' | '4:5' | '16:9'
export const SHAPES: readonly ShapeName[] = ['free', 'original', '9:16', '1:1', '4:5', '16:9']

/** Width by height, or null if any will do. */
export function ratioOf(shape: ShapeName, size: Size): number | null {
  if (shape === 'free') return null
  if (shape === 'original') return size.width / size.height
  const [across, up] = shape.split(':').map(Number) as [number, number]
  return across / up
}

const even = (value: number) => 2 * Math.floor(value / 2 + 0.5)
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/** The fewest digits that give exactly these pixels, as people may read them in a script. */
function sharesAlong(at: number, length: number, whole: number): [at: number, length: number] {
  for (let digits = 2; digits <= 6; digits++) {
    const long = Number((length / whole).toFixed(digits))
    if (pixels(long, whole) !== length) continue
    for (let more = 2; more <= 6; more++) {
      const start = Number((at / whole).toFixed(more))
      if (start + long <= 1 + 1e-9 && Math.min(pixels(start, whole), whole - length) === at) return [start, long]
    }
  }
  const long = tidyNumber(length / whole)
  return [tidyNumber(1 - long), long]
}

/** The shares that keep these pixels, which have to be even. */
export function sharesOf(box: Box, size: Size): Shares {
  const [left, width] = sharesAlong(box.x, box.width, size.width)
  const [top, height] = sharesAlong(box.y, box.height, size.height)
  return { left, top, width, height }
}

export function movedBox(box: Box, x: number, y: number, size: Size): Box {
  return { ...box, x: clamp(even(box.x + x), 0, size.width - box.width),
    y: clamp(even(box.y + y), 0, size.height - box.height) }
}

/** The even size of this shape that is nearest to a width, or the largest that there is room for. */
function sized(width: number, ratio: number, room: Size): Size | null {
  const make = (wide: number): Size => {
    if (ratio >= 1) return { width: even(wide), height: even(even(wide) / ratio) }
    const height = even(wide / ratio)
    return { width: even(height * ratio), height }
  }
  let wide = Math.min(width, room.width, room.height * ratio)
  while (Math.min(make(wide).width, make(wide).height) < SMALLEST_CROP) wide += 1
  while (make(wide).width > room.width || make(wide).height > room.height) wide -= 1
  const size = make(wide)
  return Math.min(size.width, size.height) < SMALLEST_CROP ? null : size
}

/** Whether these pixels have a shape, as nearly as even sizes can. */
export function hasShape({ width, height }: Size, ratio: number): boolean {
  return width === even(height * ratio) || height === even(width / ratio)
}

/** Which side or corner is held: -1 is left or top, 1 is right or bottom, and 0 neither. */
export type Grip = { across: -1 | 0 | 1; down: -1 | 0 | 1 }

function pulled(at: number, length: number, side: -1 | 0 | 1, by: number, whole: number): [number, number] {
  const end = at + length
  if (side === 1) return [at, clamp(even(end + by), Math.min(whole, at + SMALLEST_CROP), whole) - at]
  if (side === 0) return [at, length]
  const start = clamp(even(at + by), 0, Math.max(0, end - SMALLEST_CROP))
  return [start, end - start]
}

/** The room from what stays in place: the other side, or the middle. */
const roomFor = (at: number, length: number, side: -1 | 0 | 1, whole: number) =>
  side === 1 ? whole - at : side === -1 ? at + length : 2 * Math.min(at + length / 2, whole - at - length / 2)
const placeFor = (at: number, length: number, side: -1 | 0 | 1, now: number, whole: number) =>
  side === 1 ? at : side === -1 ? at + length - now : clamp(even(at + (length - now) / 2), 0, whole - now)

export function resizedBox(box: Box, { across, down: up }: Grip, x: number, y: number, size: Size,
  ratio: number | null): Box {
  if (ratio === null) {
    const [left, width] = pulled(box.x, box.width, across, x, size.width)
    const [top, height] = pulled(box.y, box.height, up, y, size.height)
    return { x: left, y: top, width, height }
  }
  // A side decides alone. A corner goes to the place nearest to the mouse.
  const wider = !up ? across * x : !across ? up * y * ratio
    : (across * x * ratio + up * y) * ratio / (ratio * ratio + 1)
  const next = sized(box.width + wider, ratio, {
    width: roomFor(box.x, box.width, across, size.width), height: roomFor(box.y, box.height, up, size.height),
  })
  return next ? { x: placeFor(box.x, box.width, across, next.width, size.width),
    y: placeFor(box.y, box.height, up, next.height, size.height), ...next } : box
}

/** The largest part of a box that has this shape, in its middle. */
export function shapedBox(box: Box, ratio: number, size: Size): Box {
  const next = sized(Math.min(box.width, box.height * ratio), ratio, size)
  return next ? { x: placeFor(box.x, box.width, 0, next.width, size.width),
    y: placeFor(box.y, box.height, 0, next.height, size.height), ...next } : box
}

const startAt = (at: number, side: number, long: number, whole: number) =>
  clamp(even(at) - (side < 0 ? long : 0), 0, whole - long)

/** A frame from one point to another, in this shape if there is one. */
export function drawnBox(from: { x: number; y: number }, x: number, y: number, size: Size, ratio: number | null): Box {
  const grip: Grip = { across: x < 0 ? -1 : 1, down: y < 0 ? -1 : 1 }
  // It begins as the smallest there can be, and grows.
  const { width, height } = ratio !== null && sized(0, ratio, size) || { width: SMALLEST_CROP, height: SMALLEST_CROP }
  const seed: Box = { x: startAt(from.x, grip.across, width, size.width),
    y: startAt(from.y, grip.down, height, size.height), width, height }
  if (ratio === null) return resizedBox(seed, grip, x - grip.across * width, y - grip.down * height, size, ratio)
  const wide = Math.max(Math.abs(x), Math.abs(y) * ratio)
  return resizedBox(seed, grip, grip.across * (wide - width), grip.down * (wide - width) / ratio, size, ratio)
}

/**
 * The part after typing one of its numbers. That number counts, so the others make room for it:
 * a part that starts further right gets narrower, and one that gets wider starts further left.
 */
export function typedShares(crop: Shares, key: keyof Shares, value: number, size: Size | null,
  ratio: number | null): Shares {
  const next = { ...crop, [key]: value }
  const [at, length] = key === 'left' || key === 'width' ? ['left', 'width'] as const : ['top', 'height'] as const
  if (key === at) next[length] = Math.min(next[length], tidyNumber(1 - value))
  else next[at] = Math.min(next[at], tidyNumber(1 - value))
  if (ratio === null || !size || next[length] === crop[length]) return next
  const box = cropBox(next, size)
  // What was typed stays, and the other side follows.
  const wide = length === 'width' ? box.width : box.height * ratio
  const fitting = sized(wide, ratio, key === at ? { ...size, [length]: box[length] } : size)
  return fitting ? sharesOf(movedBox({ ...box, ...fitting }, 0, 0, size), size) : crop
}
