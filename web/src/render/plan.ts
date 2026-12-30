/**
 * Works out what every frame of a finished clip shows, and what is heard. The preview and the
 * export both draw from this, so they can't disagree.
 *
 * The rules are those of the command line (advanced/graph.py, pipeline/join.py and extensions/),
 * including how ffmpeg picks frames. There, every step turns one run of evenly spaced frames
 * into another. Here each step can say which frame of the run before it a frame came from, so
 * any finished frame can be traced back to its recording.
 */
import type {
  Animation, DenoiseMode, Effect, Id, Media, Part, Position, Project, TextSize,
} from '../model/project.ts'
import {
  cutLength, floorToMillisecond, joinedLengthOf, partLength, type Rate, roundEven, tidyNumber,
} from '../model/time.ts'
import { shownWords } from '../script/generate.ts'

export type Box = { x: number; y: number; width: number; height: number }
type Size = { width: number; height: number }

/** One thing to do to the picture so far. `width` and `height` are its size afterwards. */
export type Step =
  /** Scale this part of the picture to the new size: a zoom, or a crop to a vertical video. */
  | { type: 'crop'; from: Box } & Size
  /** The whole picture at `front`, over a blurred and darkened enlargement of `back`. */
  | { type: 'blur'; back: Box; front: Box } & Size
  /** The whole picture at `picture`, with black around it. */
  | { type: 'fit'; picture: Box } & Size
  /** What a caption looks like `elapsed` seconds after it appeared. */
  | { type: 'text'; id: Id; words: string; position: Position; animation: Animation
      size: TextSize; color: string; elapsed: number; duration: number } & Size
  | { type: 'logo'; mediaId: Id; size: number; position: Position } & Size
  /** Scale this part of the picture, which has fractions of pixels, to the whole. */
  | { type: 'shake'; from: Box }
  /** 1 is unchanged and 0 is black. */
  | { type: 'fade'; brightness: number }
  | { type: 'black-and-white' }
  | { type: 'vhs'; strength: number }

export type PlannedFrame = {
  /** Which cut it belongs to, counted from 0. */
  part: number
  mediaId: Id
  /**
   * The frame of the recording, counted from 0, and when it starts there. The recording may
   * have no such frame, if it stops early or its length is unknown: then draw its last real one.
   */
  sourceFrame: number
  sourceTime: number
  /** In the order to do them. Steps that change nothing at this moment are left out. */
  steps: Step[]
}

/** What to do to the sound so far, in order. Lengths are in seconds, as heard. */
export type SoundChange =
  /** Stretch it without changing its pitch. It then lasts `length`. */
  | { type: 'slow'; factor: number; length: number }
  | { type: 'mute' }
  /** Add this file from its beginning, for at most `length`. */
  | { type: 'music'; mediaId: Id; volume: number; length: number }
  | { type: 'volume'; amount: number }
  | { type: 'fade-out'; start: number; length: number }
  /** Not possible in the browser. */
  | { type: 'denoise'; mode: DenoiseMode }

export type SoundPart = {
  /** Null for a recording without sound. */
  mediaId: Id | null
  start: number
  length: number
  changes: SoundChange[]
  /** After the changes it is cut or filled with silence to this, the length of its picture. */
  duration: number
}
export type SoundPlan = {
  /** Whether the finished clip has any sound. */
  hasSound: boolean
  /** Played one after another. */
  parts: SoundPart[]
  /** Then done to all of it. */
  changes: SoundChange[]
}

export type RenderPlan = Size & {
  fps: Rate
  frameCount: number
  /** Seconds. */
  duration: number
  /** Frames count from 0. */
  frameAt(n: number): PlannedFrame
  sound: SoundPlan
}

/** Floating point noise, in frames. ffmpeg's times are exact fractions. */
const NOISE = 1e-6
const MICROSECONDS = 1_000_000
/** pipeline/join.py moves pictures this many microseconds earlier before matching them to a frame rate. */
const JOIN_SHIFT = 833
const VERTICAL = { width: 1080, height: 1920 }
const SIDEWAYS = 11
const UPWARDS = 8

/** The first frame at or after a time, as frame_at in pipeline/caption.py. */
function frameFrom(seconds: number, fps: number): number {
  return Math.ceil(Number((seconds * fps).toFixed(3)))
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

/** Frame i is shown from `start + i / fps` seconds. */
type Stream = Size & {
  rate: Rate
  fps: number
  start: number
  count: number
  /** ffmpeg keeps times as whole ticks, and this says how many there are in how many seconds. */
  clock: Rate
  /** The tick at which frame i starts. */
  ticks(i: number): number
  at(i: number): PlannedFrame
}
/** What times in a script refer to, and how long that lasts as watched. */
type Clock = { start: number; end: number; length: number }

/** Seconds as watched, for a time on the clock. */
function watched(time: number, { start, end, length }: Clock): number {
  return tidyNumber((time - start) * length / (end - start))
}

/**
 * The frame of a stream that frame n shows after ffmpeg's fps filter: the last one that goes to n
 * or before it. The filter goes to the nearest frame, and halves up. `retime` changes the ticks
 * first, and `clock` counts what it returns. From where the stream ends, also to the nearest
 * frame, the frame before that is held; so at a lower rate, the stream's last may never show.
 */
function shownAt(n: number, rate: Rate, stream: Stream, clock: Rate, speed: number,
  retime: (ticks: number) => number): number {
  // In whole numbers, so that halves are exact.
  const whole = clock[0] * rate[1]
  const nearest = (ticks: number) => Math.floor((2 * ticks * clock[1] * rate[0] + whole) / (2 * whole))
  const place = (i: number) => nearest(retime(stream.ticks(i)))
  const lasting = Math.round(clock[0] * stream.rate[1] / (clock[1] * stream.rate[0]))
  const end = nearest(retime(stream.ticks(stream.count - 1)) + lasting)
  const past = Math.ceil((n + 1) * rate[1] / rate[0] * speed * stream.fps) + 2
  let i = Math.min(stream.count - 1, past)
  while (i > 0 && place(i) > Math.min(n, end - 1)) i--
  return i
}

/** The ticks in a second of a file. If they weren't noted, those that ffmpeg itself would use. */
function timescaleOf(media: Media, [count]: Rate): number {
  if (media.timescale) return media.timescale
  if (/\.(mkv|webm)$/i.test(media.name)) return 1000
  let ticks = count
  while (ticks < 10_000) ticks *= 2
  return ticks
}

function source(part: Part, media: Media): Stream {
  if (!media.width || !media.height || !media.fps || media.hasAudio === undefined)
    throw new RangeError(`the size, frame rate or sound of ${media.name} is unknown`)
  const rate: Rate = [media.fps[0], media.fps[1]]
  const fps = rate[0] / rate[1]
  const timescale = timescaleOf(media, rate)
  const tick = (frame: number) => Math.round(frame * rate[1] * timescale / rate[0])
  const [start, end] = [floorToMillisecond(part.start), floorToMillisecond(part.end)]
  const from = Math.round(start * timescale)
  let first = Math.max(0, Math.floor(start * fps) - 1)
  while (tick(first) < from) first++
  // The length counts from the first frame, not from the start of the cut.
  const lasting = Math.round(tidyNumber(end - start) * timescale)
  let last = first + Math.ceil((end - start) * fps) + 1
  while (last > first && tick(last) - tick(first) >= lasting) last--
  // The sound may go on for longer than the picture.
  if (media.duration !== undefined) last = Math.min(last, Math.round(media.duration * fps) - 1)
  return {
    width: media.width, height: media.height, rate, fps, start: first / fps - start,
    count: Math.max(1, last - first + 1), clock: [timescale, 1], ticks: (i) => tick(first + i) - from,
    at: (i) => ({
      part: 0, mediaId: media.id, sourceFrame: first + i, sourceTime: (first + i) / fps, steps: [],
    }),
  }
}

/** Stretches the time between frames, drops fractions of ticks, and goes to the nearest frames. */
function slow(stream: Stream, factor: number, length: number): Stream {
  const { rate, fps, clock } = stream
  const from = stream.ticks(0)
  return {
    ...stream, start: 0, count: Math.max(1, frameFrom(length, fps)), clock: rate, ticks: (i) => i,
    at: (n) => stream.at(shownAt(n, rate, stream, clock, factor,
      (ticks) => Math.trunc((ticks - from) / factor))),
  }
}

/** Adds a step to every frame for which `make` gives one. */
function change(stream: Stream, make: (i: number) => Step | null, size: Size = stream): Stream {
  return {
    ...stream, width: size.width, height: size.height,
    at(i) {
      const frame = stream.at(i)
      const step = make(i)
      if (step) frame.steps.push(step)
      return frame
    },
  }
}

// Geometry, as in advanced/graph.py.

function even(size: number): number {
  return Math.max(2, 2 * roundEven(size / 2))
}

/** Where ffmpeg really puts things: colors are stored for pairs of pixels. */
function evenPlace(at: number): number {
  return 2 * Math.floor(Math.trunc(at) / 2)
}

/** How far across and down a position is, from 0 to 1. */
export function shares(position: Position): { across: number; down: number } {
  const has = (side: string) => position.split('-').includes(side)
  return {
    across: has('left') ? 0 : has('right') ? 1 : 0.5, down: has('top') ? 0 : has('bottom') ? 1 : 0.5,
  }
}

function crop(from: Size, to: Size, position: Position): Box {
  const [width, height] = [even(to.width), even(to.height)]
  const { across, down } = shares(position)
  return {
    x: evenPlace(roundEven((from.width - width) * across)),
    y: evenPlace(roundEven((from.height - height) * down)), width, height,
  }
}

function centered(size: Size, frame: Size): Box {
  return {
    x: evenPlace((frame.width - size.width) / 2), y: evenPlace((frame.height - size.height) / 2), ...size,
  }
}

function zoom(stream: Stream, amount: number, position: Position): Stream {
  const { width, height } = stream
  const from = crop(stream, { width: width / amount, height: height / amount }, position)
  return change(stream, () => ({ type: 'crop', from, width, height }))
}

function vertical(stream: Stream, how: 'blur' | Position): Stream {
  const { width, height } = VERTICAL
  const fill = {
    width: Math.min(stream.width, stream.height * width / height),
    height: Math.min(stream.height, stream.width * height / width),
  }
  if (how !== 'blur') {
    const from = crop(stream, fill, how)
    return change(stream, () => ({ type: 'crop', from, width, height }), VERTICAL)
  }
  const whole = Math.min(width / stream.width, height / stream.height)
  const back = crop(stream, fill, 'center')
  const front = centered(
    { width: even(stream.width * whole), height: even(stream.height * whole) }, VERTICAL)
  return change(stream, () => ({ type: 'blur', back, front, width, height }), VERTICAL)
}

function fit(stream: Stream, { width, height }: Size): Stream {
  if (stream.width === width && stream.height === height) return stream
  const picture = centered({
    width: Math.min(width, Math.round(height * stream.width / stream.height)),
    height: Math.min(height, Math.round(width * stream.height / stream.width)),
  }, { width, height })
  return change(stream, () => ({ type: 'fit', picture, width, height }), { width, height })
}

// Effects that change over time

function text(stream: Stream, effect: Extract<Effect, { type: 'text' }>, clock: Clock): Stream {
  const words = shownWords(effect.words)
  if (!words) return stream
  const { width, height, fps } = stream
  const { id, position, animation, size, color, range } = effect
  const start = range ? watched(floorToMillisecond(range.start), clock) : 0
  const duration = range
    ? tidyNumber(watched(Math.min(floorToMillisecond(range.end), clock.end), clock) - start)
    : clock.length
  const first = frameFrom(start, fps)
  const last = Math.max(first + 1, frameFrom(start + duration, fps))
  const held = last >= frameFrom(clock.length, fps)
  return change(stream, (i) => {
    // Caption frames are timed half a frame early.
    let number = Math.floor(stream.start * fps + i + 0.5 + NOISE)
    if (held) number = Math.min(number, last - 1)
    if (number < first || number >= last) return null
    const elapsed = Math.max(0, number / fps - start)
    return {
      type: 'text', id, words, position, animation, size, color, elapsed, duration, width, height,
    }
  })
}

function fadeOut(stream: Stream, start: number, length: number): Stream {
  // One frame early, so that the last frame is fully black.
  const frame = 1 / stream.fps
  const lasting = Math.max(frame, length - frame)
  return change(stream, (i) => {
    const gone = (stream.start + i * frame - start) / lasting
    // The last frame's own share may come out as 0.9999999.
    return gone <= NOISE ? null : { type: 'fade', brightness: gone > 1 - NOISE ? 0 : 1 - gone }
  })
}

/** As extensions/shake.py. It counts frames as they come, whatever their times. */
function shake(before: Stream, effect: Extract<Effect, { type: 'shake' }>, clock: Clock): Stream {
  const { fps, width, height } = before
  // It first moves frames to the nearest whole frame time.
  const from = Math.floor(before.start * fps + 0.5 + NOISE)
  const stream: Stream = {
    ...before, start: from / fps, clock: before.rate, ticks: (i) => from + i,
  }
  const strength = tidyNumber(effect.strength)
  const moment = (time: number) => (floorToMillisecond(time) - clock.start) * clock.length
    / (clock.end - clock.start)
  const start = roundEven(moment(effect.range.start) * fps)
  const end = roundEven(Math.min(moment(effect.range.end), clock.length) * fps)
  const count = Math.max(1, end - start)
  const [insetX, insetY] = [width * strength, height * strength]
  const swing = Math.min(insetX, insetY)
  return change(stream, (i) => {
    const since = i - start
    if (since < 0 || since >= count) return null
    // The force goes from 1 to 0 during the shake.
    const force = 1 - since / count
    const move = (speed: number) => swing * Math.cos(2 * Math.PI * speed * since / fps)
    return {
      type: 'shake',
      from: {
        x: force * (insetX + move(SIDEWAYS)), y: force * (insetY + move(UPWARDS)),
        width: width - 2 * force * insetX, height: height - 2 * force * insetY,
      },
    }
  })
}

/** Does effects in their order to a picture and its sound. */
function apply(picture: Stream, effects: readonly Effect[], clock: Clock, sound: SoundChange[]): Stream {
  for (const effect of effects) {
    switch (effect.type) {
      case 'slow': {
        const factor = tidyNumber(effect.factor)
        clock = { ...clock, length: tidyNumber(clock.length / factor) }
        picture = slow(picture, factor, clock.length)
        sound.push({ type: 'slow', factor, length: clock.length })
        break
      }
      case 'zoom': picture = zoom(picture, tidyNumber(effect.amount), effect.position); break
      case 'vertical': picture = vertical(picture, effect.fit); break
      case 'text': picture = text(picture, effect, clock); break
      case 'shake': picture = shake(picture, effect, clock); break
      case 'fade-out': {
        const length = floorToMillisecond(effect.length)
        const start = tidyNumber(clock.length - length)
        picture = fadeOut(picture, start, length)
        sound.push({ type: 'fade-out', start, length })
        break
      }
      case 'black-and-white': picture = change(picture, () => ({ type: 'black-and-white' })); break
      case 'vhs': {
        const strength = tidyNumber(effect.strength)
        picture = change(picture, () => ({ type: 'vhs', strength }))
        break
      }
      case 'logo': {
        const { mediaId, position } = effect
        const { width, height } = picture
        const size = tidyNumber(effect.size)
        picture = change(picture, () => ({ type: 'logo', mediaId, size, position, width, height }))
        break
      }
      case 'music':
        sound.push({
          type: 'music', mediaId: effect.mediaId, volume: tidyNumber(effect.volume),
          length: clock.length,
        })
        break
      case 'volume': sound.push({ type: 'volume', amount: tidyNumber(effect.amount) }); break
      case 'denoise': sound.push({ type: 'denoise', mode: effect.mode }); break
      case 'mute': sound.push({ type: 'mute' }); break
    }
  }
  return picture
}

function hasSound(before: boolean, changes: readonly SoundChange[]): boolean {
  return changes.reduce((has, { type }) => type === 'music' || (has && type !== 'mute'), before)
}

function join(parts: Stream[], counts: number[]): Stream {
  const { width, height, rate, fps } = parts[0]!
  const fitted = parts.map((one) => fit(one, { width, height }))
  const firsts: number[] = []
  let total = 0
  for (const count of counts) {
    firsts.push(total)
    total += count
  }
  // A part ends one frame length after its last frame starts, each rounded to a microsecond.
  const micro = (frames: number) => Math.round(frames * rate[1] * MICROSECONDS / rate[0])
  const starts: number[] = []
  let end = 0
  for (const count of counts) {
    starts.push(end)
    end += micro(count - 1) + micro(1)
  }
  const shown = (n: number, stream: Stream) => {
    const { clock } = stream
    return shownAt(n, rate, stream, [MICROSECONDS, 1], 1,
      (ticks) => Math.round(ticks * clock[1] * MICROSECONDS / clock[0]) - JOIN_SHIFT)
  }
  const partAt = (n: number) => firsts.findLastIndex((first) => first <= n)
  return {
    width, height, rate, fps, start: 0, count: total, clock: [MICROSECONDS, 1],
    ticks: (n) => starts[partAt(n)]! + micro(n - firsts[partAt(n)]!),
    at(n) {
      const part = partAt(n)
      const stream = fitted[part]!
      return { ...stream.at(shown(n - firsts[part]!, stream)), part }
    },
  }
}

/** Throws RangeError if the clip isn't there, has no cuts, or uses a file with unknown facts. */
export function planClip(project: Project, clipId: Id): RenderPlan {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip) throw new RangeError(`no clip ${clipId}`)
  if (!clip.parts.length) throw new RangeError(`${clip.name} has no cuts yet`)
  const recordings = clip.parts.map((part) => {
    const media = project.media.find((one) => one.id === part.mediaId)
    if (!media) throw new RangeError('the recording is missing')
    return media
  })
  const soundChanges = clip.parts.map((): SoundChange[] => [])
  const pictures = clip.parts.map((part, i) => {
    const clock = {
      start: floorToMillisecond(part.start), end: floorToMillisecond(part.end), length: cutLength(part),
    }
    return apply(source(part, recordings[i]!), part.effects, clock, soundChanges[i]!)
  })
  const fps = recordings[0]!.fps!
  const rate = fps[0] / fps[1]
  const counts = frameCounts(clip.parts.map(partLength), rate)
  const parts = clip.parts.map((part, i): SoundPart => ({
    mediaId: recordings[i]!.hasAudio ? part.mediaId : null,
    start: floorToMillisecond(part.start), length: cutLength(part), changes: soundChanges[i]!,
    duration: counts[i]! / rate,
  }))
  const length = joinedLengthOf(clip)
  const changes: SoundChange[] = []
  const picture = apply(
    join(pictures, counts), clip.finish, { start: 0, end: length, length }, changes)
  const anySound = parts.some((part) => hasSound(part.mediaId !== null, part.changes))
  return {
    width: picture.width, height: picture.height, fps: [fps[0], fps[1]], frameCount: picture.count,
    duration: picture.count / rate,
    frameAt(n) {
      if (!Number.isInteger(n) || n < 0 || n >= picture.count)
        throw new RangeError(`no frame ${n} in ${picture.count}`)
      return picture.at(n)
    },
    sound: { hasSound: hasSound(anySound, changes), parts, changes },
  }
}
