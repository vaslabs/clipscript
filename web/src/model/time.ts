import type { Clip, Effect, Id, Part, Project, Range } from './project.ts'

/** Frames per second as a fraction, such as [30000, 1001]. */
export type Rate = readonly [number, number]

/**
 * Down, never up: the command line takes the first frame at or after a time, so rounding up
 * could move a cut by a frame. The small addition undoes floating point noise.
 */
export function floorToMillisecond(seconds: number): number {
  return Math.floor(seconds * 1000 + 1e-6) / 1000
}

/** A time as scripts write it: 31:09, 01:02.5, 65:03. */
export function formatTime(seconds: number): string {
  const total = Math.round(floorToMillisecond(seconds) * 1000)
  const minutes = String(Math.floor(total / 60_000)).padStart(2, '0')
  const whole = String(Math.floor(total / 1000) % 60).padStart(2, '0')
  const rest = String(total % 1000).padStart(3, '0').replace(/0+$/, '')
  return `${minutes}:${whole}${rest && `.${rest}`}`
}

/** Seconds from what a person types: 31:09, 1:02:03.5, 75.2 or 75,2. Null if it isn't a time. */
export function parseTime(typed: string): number | null {
  const match = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:[.,]\d*)?|[.,]\d+)$/.exec(typed.trim())
  if (!match) return null
  const [, hours, minutes, last] = match
  const seconds = Number(last!.replace(',', '.'))
  if (minutes !== undefined && seconds >= 60) return null
  if (hours !== undefined && Number(minutes) >= 60) return null
  const total = Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + seconds
  return Number.isFinite(total) ? floorToMillisecond(total) : null
}

/** When a frame starts. */
export function frameTime(frame: number, [count, seconds]: Rate): number {
  return frame * seconds / count
}

/**
 * The frame that is on screen at a time. Times are kept rounded down to the millisecond, so
 * the last millisecond before a frame counts as that frame.
 */
export function frameAt(time: number, [count, seconds]: Rate): number {
  return Math.floor((time + 0.001) * count / seconds - 1e-6)
}

/** The first frame at or after a time: where a cut that starts there begins. */
export function firstFrameFrom(time: number, [count, seconds]: Rate): number {
  return Math.ceil(time * count / seconds - 1e-6)
}

/** Rounds to 6 decimals exactly as Python's round() does, which the command line uses. */
export function tidyNumber(value: number): number {
  // toFixed works on the exact value too, but takes halves up; Python takes the even digit.
  // Only odd multiples of 1/128 are exactly half a millionth.
  if (Math.abs(value * 128 % 2) === 1) {
    const below = Math.floor(value * 1e6)
    return (below % 2 === 0 ? below : below + 1) / 1e6
  }
  return Number(value.toFixed(6))
}

/** Rounds to a whole number as Python does: halves go to the even one. */
export function roundEven(value: number): number {
  const below = Math.floor(value)
  if (value - below !== 0.5) return Math.round(value)
  return below % 2 === 0 ? below : below + 1
}

/** How long the video is before each effect, and after the last. Only slow motion changes it. */
export function lengthsThrough(length: number, effects: readonly Effect[]): number[] {
  const lengths = [length]
  for (const effect of effects) {
    // Rounded at every step, like the command line.
    if (effect.type === 'slow') length = tidyNumber(length / tidyNumber(effect.factor))
    lengths.push(length)
  }
  return lengths
}

/** How long something is after some effects. */
export function lengthAfter(length: number, effects: readonly Effect[]): number {
  return lengthsThrough(length, effects).at(-1)!
}

/** A cut's length in the recording. */
export function cutLength({ start, end }: Range): number {
  return tidyNumber(floorToMillisecond(end) - floorToMillisecond(start))
}

/** A cut's length as watched. */
export function partLength(part: Part): number {
  return lengthAfter(cutLength(part), part.effects)
}

/** All cuts one after another: the clock that times in the finish use. */
export function joinedLengthOf(clip: Clip): number {
  return tidyNumber(clip.parts.reduce((sum, part) => sum + partLength(part), 0))
}

/** The finished clip's length as watched. */
export function clipLengthOf(clip: Clip): number {
  return lengthAfter(joinedLengthOf(clip), clip.finish)
}

function find(project: Project, clipId: Id): Clip {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip) throw new RangeError(`no clip ${clipId}`)
  return clip
}

export function joinedLength(project: Project, clipId: Id): number {
  return joinedLengthOf(find(project, clipId))
}

export function clipLength(project: Project, clipId: Id): number {
  return clipLengthOf(find(project, clipId))
}
