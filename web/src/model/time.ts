import type { Clip, Effect, Id, Media, Part, Project, Range } from './project.ts'

/** Frames per second as a fraction, such as [30000, 1001]. */
export type Rate = readonly [number, number]

/**
 * Down, never up: the command line takes the first frame at or after a time, so rounding up
 * could move a cut by a frame. The small addition undoes floating point noise.
 */
export function floorToMillisecond(seconds: number): number {
  return Math.floor(seconds * 1000 + 1e-6) / 1000
}

/** A time as people see it, in milliseconds at most: 31:09, 01:02.5, 65:03. */
export function formatTime(seconds: number): string {
  return scriptTime(floorToMillisecond(seconds))
}

/** A time as scripts write it: the same, but exact ends of cuts may need 6 decimals. */
export function scriptTime(seconds: number): string {
  const total = Math.round(seconds * 1e6)
  const minutes = String(Math.floor(total / 60e6)).padStart(2, '0')
  const whole = String(Math.floor(total / 1e6) % 60).padStart(2, '0')
  const rest = String(total % 1e6).padStart(6, '0').replace(/0+$/, '')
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

/** The ticks in a second of a file. If they weren't noted, those that ffmpeg itself would use. */
export function timescaleOf(media: Media, [count]: Rate): number {
  if (media.timescale) return media.timescale
  if (/\.(mkv|webm)$/i.test(media.name)) return 1000
  let ticks = count
  while (ticks < 10_000) ticks *= 2
  return ticks
}

/** The first frame that a file has at or after a time. Files keep times in whole ticks. */
export function firstFrameIn(media: Media, rate: Rate, time: number): number {
  const timescale = timescaleOf(media, rate)
  const from = Math.round(time * timescale)
  let frame = Math.max(0, Math.floor(time * rate[0] / rate[1]) - 1)
  while (Math.round(frame * rate[1] * timescale / rate[0]) < from) frame++
  return frame
}

/**
 * The times a cut has by itself. It starts at the millisecond it was given, and lasts as long as
 * the frames that its times select. Lengths in milliseconds would each be a little off, and
 * after a dozen cuts the command line would lose a frame or show one that wasn't marked.
 *
 * It is the number of frames that is exact. If someone types a start between two frames, the
 * first frame is held from there, and the last is dropped, as the command line does.
 */
export function exactRange(part: Pick<Part, 'mediaId' | 'start' | 'end'>,
  media: readonly Media[]): Range {
  const [start, end] = [floorToMillisecond(part.start), floorToMillisecond(part.end)]
  const file = media.find((one) => one.id === part.mediaId)
  if (!file?.fps) return { start, end }
  const { fps, duration = Infinity } = file
  const first = firstFrameIn(file, fps, start)
  // The sound may go on for longer than the picture.
  const next = Math.min(firstFrameIn(file, fps, end), Math.round(duration * fps[0] / fps[1]))
  const exact = tidyNumber(start + frameTime(Math.max(1, next - first), fps))
  return { start, end: Math.min(exact, Math.max(end, duration)) }
}

/**
 * The times of an effect on the exact clock. One that lasts to the end that people see lasts to
 * the exact end, and one that starts during the last frame is on that frame.
 */
export function effectRange(range: Range, seen: Range, exact: Range, rate?: Rate): Range {
  const [start, end] = [floorToMillisecond(range.start), floorToMillisecond(range.end)]
  const latest = rate ? floorToMillisecond(exact.end - frameTime(1, rate)) : start
  return {
    start: Math.min(start, Math.max(exact.start, latest)),
    end: end >= floorToMillisecond(seen.end) ? exact.end : Math.min(end, exact.end),
  }
}

/** A cut's length in the recording: its frames, at the recording's rate. See `exactCuts`. */
export function cutLength(part: Pick<Part, 'mediaId' | 'start' | 'end'>,
  media: readonly Media[]): number {
  const { start, end } = exactRange(part, media)
  return tidyNumber(end - start)
}

/** A cut's length as watched. */
export function partLength(part: Part, media: readonly Media[]): number {
  return lengthAfter(cutLength(part, media), part.effects)
}

/** `length` is in the recording, and `watched` is after the cut's slow motion. */
export type ExactCut = Range & { length: number; watched: number }

/** How close to the middle of a frame the end of a cut may be, in frames of the clip. */
const UNCLEAR = 0.02

/**
 * The times that every cut of a clip gets. The script, the plan and the joined clock all use
 * these.
 *
 * The command line gives each cut the frames up to the nearest whole one of all cuts so far. If
 * slow motion makes that a half, such as 17.5, the frame rate decides, and ffmpeg measures it a
 * millionth off in some files. So a cut that ends near a half is made a little shorter, which
 * always rounds down. That is less than a frame, so it still selects the same ones.
 */
export function exactCuts({ parts }: Clip, media: readonly Media[]): ExactCut[] {
  const rate = media.find((one) => one.id === parts[0]?.mediaId)?.fps
  let total = 0
  return parts.map((part) => {
    const { start, end } = exactRange(part, media)
    const cut = (to: number): ExactCut => {
      const length = tidyNumber(to - start)
      return { start, end: to, length, watched: lengthAfter(length, part.effects) }
    }
    let exact = cut(end)
    if (rate) {
      const frames = frameCount(total + exact.watched, rate)
      const over = frames - Math.floor(frames) - (0.5 - UNCLEAR)
      const slowdown = lengthAfter(1, part.effects)
      if (over > 0 && over < 2 * UNCLEAR)
        exact = cut(tidyNumber(end - frameTime(over, rate) / slowdown))
    }
    total += exact.watched
    return exact
  })
}

function frameCount(seconds: number, [count, per]: Rate): number {
  return seconds * count / per
}

/** All cuts one after another: the clock that times in the finish use. */
export function joinedLengthOf(clip: Clip, media: readonly Media[]): number {
  return tidyNumber(exactCuts(clip, media).reduce((sum, { watched }) => sum + watched, 0))
}

/** Where a moment of a cut's recording is on the joined clock. */
export function joinedTime(clip: Clip, media: readonly Media[], index: number, at: number): number {
  const part = clip.parts[index]!
  const cuts = exactCuts(clip, media)
  const inside = Math.min(lengthAfter(at - part.start, part.effects), cuts[index]!.watched)
  return cuts.slice(0, index).reduce((sum, { watched }) => sum + watched, 0) + inside
}

/** The finished clip's length as watched. */
export function clipLengthOf(clip: Clip, media: readonly Media[]): number {
  return lengthAfter(joinedLengthOf(clip, media), clip.finish)
}

/** How many frames each cut gets, as frame_counts in pipeline/join.py. */
export function frameCounts(lengths: readonly number[], fps: number): number[] {
  const counts: number[] = []
  let [length, sum] = [0, 0]
  for (const part of lengths) {
    length += part
    const count = Math.max(1, roundEven(length * fps) - sum)
    counts.push(count)
    sum += count
  }
  return counts
}

function find(project: Project, clipId: Id): Clip {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip) throw new RangeError(`no clip ${clipId}`)
  return clip
}

export function joinedLength(project: Project, clipId: Id): number {
  return joinedLengthOf(find(project, clipId), project.media)
}

export function clipLength(project: Project, clipId: Id): number {
  return clipLengthOf(find(project, clipId), project.media)
}
