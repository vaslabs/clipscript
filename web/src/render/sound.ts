/**
 * Makes the sound of a finished clip, as advanced/graph.py does, at 48 kHz in stereo.
 *
 * Every change is a track that can be asked for any stretch of itself, and asks the track before
 * it for what it needs. So a preview can start anywhere without waiting for the whole clip, and
 * gets exactly the samples that end up in the finished video. Times inside are whole samples.
 */
import { aMoment, CantUse } from '../media/source.ts'
import type { Id, Range } from '../model/project.ts'
import type { RenderPlan, SoundChange, SoundPart } from './plan.ts'

export const SAMPLE_RATE = 48_000

/** Two sides of the same length, at 48 kHz. */
export type Stereo = { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }
/**
 * Reads the sound of a recording or a music file between two moments in seconds. There is
 * silence before 0 and after its end.
 */
export type SoundReader = (mediaId: Id, start: number, end: number) => Promise<Stereo>

export type ClipSound = {
  /** Seconds. */
  duration: number
  /** Whether noise removal was left out, because browsers can't do it. */
  skipsDenoise: boolean
  /** The sound between two moments in seconds: all of it, or only a stretch. */
  read(start: number, end: number): Promise<Stereo>
}

/** Peaks allowed in a mix with music, and in sound that was made louder. */
const MIX_LIMIT = 0.97
const VOLUME_LIMIT = 0.95

type Track = {
  length: number
  /** `from` and `to` lie inside the track. */
  read(from: number, to: number): Promise<Stereo>
}

const samples = (seconds: number) => Math.round(seconds * SAMPLE_RATE)

function silence(length: number): Stereo {
  return { left: new Float32Array(length), right: new Float32Array(length) }
}

/** Copies `part` into `whole`, where `part` begins `at` samples after `whole` does. */
function place(whole: Stereo, part: Stereo, at: number): void {
  const from = Math.max(0, -at)
  const to = Math.min(part.left.length, whole.left.length - at)
  if (from >= to) return
  whole.left.set(part.left.subarray(from, to), at + from)
  whole.right.set(part.right.subarray(from, to), at + from)
}

/** Any stretch of a track, or of nothing, with silence before its start and after its end. */
async function stretch(track: Track | null, from: number, to: number): Promise<Stereo> {
  const [first, last] = [Math.max(0, from), Math.min(to, track?.length ?? 0)]
  if (!track || first >= last) return silence(to - from)
  const inside = await track.read(first, last)
  if (first === from && last === to) return inside
  const whole = silence(to - from)
  place(whole, inside, first - from)
  return whole
}

/** `make` gives what each sample is multiplied by. */
function louder(track: Track, make: (at: number) => number): Track {
  return {
    ...track,
    async read(from, to) {
      const { left, right } = await track.read(from, to)
      for (let i = 0; i < left.length; i++) {
        const by = make(from + i)
        left[i]! *= by
        right[i]! *= by
      }
      return { left, right }
    },
  }
}

/** As RAMP in advanced/graph.py. */
const RAMP = 0.001

/**
 * How much of a change is heard at each sample: 1 during this time, and 0 away from it. Half at the
 * edges, so that two changes in a row don't add up there.
 */
function shareOf({ start, end }: Range, atEdges = 0.5): (at: number) => number {
  return (at) => {
    const seconds = at / SAMPLE_RATE
    return Math.min(1, Math.max(0, atEdges + Math.min(seconds - start, end - seconds) / RAMP))
  }
}

/** The track, changed only for a part of the time. What is before and after can't influence that. */
function partly(track: Track, part: Range, change: (track: Track) => Track): Track {
  const share = shareOf(part)
  const changed = change(louder(track, (at) => share(at) > 0 ? 1 : 0))
  const [first, last] = [samples(part.start - RAMP) - 1, samples(part.end + RAMP) + 1]
  return {
    ...track,
    async read(from, to) {
      if (to <= first || from >= last) return track.read(from, to)
      const [before, after] = await Promise.all([track.read(from, to), changed.read(from, to)])
      for (let i = 0; i < to - from; i++) {
        const by = share(from + i)
        before.left[i]! += (after.left[i]! - before.left[i]!) * by
        before.right[i]! += (after.right[i]! - before.right[i]!) * by
      }
      return before
    },
  }
}

// Reading files

const PIECE = 4 * SAMPLE_RATE
/** Read on both sides and dropped, because changing the sample rate spoils the ends. */
const MARGIN = 0.2 * SAMPLE_RATE
/** About 1.7 MB each. */
const KEPT_PIECES = 16

/**
 * Keeps the pieces that were read last, for the whole clip together. A preview hands them on when
 * the clip is edited, so that files aren't read again. It must not when a file is replaced.
 */
export class Pieces {
  readonly #kept = new Map<string, Promise<Stereo>>()

  get(key: string, read: () => Promise<Stereo>): Promise<Stereo> {
    let piece = this.#kept.get(key)
    if (piece) this.#kept.delete(key)
    else {
      piece = read()
      piece.catch(() => this.#kept.delete(key))
    }
    this.#kept.set(key, piece)
    if (this.#kept.size > KEPT_PIECES) this.#kept.delete(this.#kept.keys().next().value!)
    return piece
  }
}

/** Part of a file, always read in the same pieces, so that every stretch comes out the same. */
function file(mediaId: Id, start: number, length: number, read: SoundReader, pieces: Pieces): Track {
  const piece = (number: number) => pieces.get(`${mediaId} ${start} ${number}`, () => {
    const first = number * PIECE
    return read(mediaId, start + (first - MARGIN) / SAMPLE_RATE,
      start + (first + PIECE + MARGIN) / SAMPLE_RATE)
  })
  return {
    length: samples(length),
    async read(from, to) {
      const whole = silence(to - from)
      for (let number = Math.floor(from / PIECE); number * PIECE < to; number++) {
        const { left, right } = await piece(number)
        const inside = {
          left: left.subarray(MARGIN, MARGIN + PIECE), right: right.subarray(MARGIN, MARGIN + PIECE),
        }
        place(whole, inside, number * PIECE - from)
      }
      return whole
    },
  }
}

// Holding back peaks

/** The strength is worked out for this many samples at a time. */
const BLOCK = 32
/** It goes down in 5 ms before a peak and comes back in 50 ms, like ffmpeg's alimiter. */
const ATTACK = 8
const RELEASE = 75

/**
 * Makes the sound around loud peaks quieter, so that none is above `limit`. It depends only on
 * the sound nearby, so that any stretch comes out the same.
 */
function limited(track: Track, limit: number): Track {
  return {
    ...track,
    async read(from, to) {
      const firstBlock = Math.floor(from / BLOCK) - 1
      const blocks = Math.ceil(to / BLOCK) + 1 - firstBlock
      // How much each block is too loud, starting RELEASE blocks earlier.
      const start = (firstBlock - RELEASE) * BLOCK
      const heard = await stretch(track, start, start + (RELEASE + blocks + ATTACK) * BLOCK)
      const excess = new Float32Array(RELEASE + blocks + ATTACK)
      let any = false
      for (let i = 0; i < excess.length; i++) {
        let peak = 0
        for (let k = i * BLOCK; k < (i + 1) * BLOCK; k++)
          peak = Math.max(peak, Math.abs(heard.left[k]!), Math.abs(heard.right[k]!))
        if (peak > limit) {
          excess[i] = 1 - limit / peak
          any = true
        }
      }
      const offset = from - start
      const result = {
        left: heard.left.slice(offset, offset + to - from),
        right: heard.right.slice(offset, offset + to - from),
      }
      if (!any) return result

      const held = new Float32Array(blocks)
      for (let i = 0; i < blocks; i++) {
        const at = i + RELEASE
        for (let k = -RELEASE; k <= ATTACK; k++) {
          const share = k < 0 ? 1 + k / (RELEASE + 1) : 1 - k / (ATTACK + 1)
          held[i] = Math.max(held[i]!, excess[at + k]! * share)
        }
      }
      // Between blocks it moves in a straight line, never above what either of them needs.
      for (let i = 0; i < to - from; i++) {
        const at = from + i - firstBlock * BLOCK
        const block = Math.floor(at / BLOCK)
        const before = Math.max(held[block - 1]!, held[block]!)
        const after = Math.max(held[block]!, held[block + 1]!)
        const by = 1 - before - (after - before) * (at / BLOCK - block)
        result.left[i]! *= by
        result.right[i]! *= by
      }
      return result
    },
  }
}

// Slow motion that keeps the pitch

/**
 * Slowed sound is made of overlapping windows, one every HOP samples and twice as long, taken
 * from the slower place in the sound before. Each is moved by up to SEARCH samples to where the
 * waves continue the window before it (WSOLA). 512 on each side finds pitches down to 47 Hz.
 */
const HOP = 1024
const SEARCH = 512
/** Looks at averages of this many samples first. */
const COARSE = 4
const BATCH = 48
/** How far the middle of a window may be from where the speed alone would put it. */
const REACH = SEARCH + COARSE

const HALF_WINDOW = Float32Array.from({ length: HOP }, (_, i) => 0.5 + 0.5 * Math.cos(Math.PI * i / HOP))

function averages(side: Float32Array, from: number, count: number): Float32Array {
  const result = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    let sum = 0
    for (let k = 0; k < COARSE; k++) sum += side[from + i * COARSE + k]!
    result[i] = sum / COARSE
  }
  return result
}

/**
 * How alike the wanted sound and each place in `sides` are, from -1 to 1, by how much they move
 * together. Places are `0..count - 1` samples after `from`.
 */
function likeness(wanted: Float32Array[], sides: Float32Array[], from: number, count: number): Float64Array {
  const size = wanted[0]!.length
  let energy = 0
  for (const side of wanted) for (const value of side) energy += value * value
  const result = new Float64Array(count)
  // Too quiet to compare.
  if (energy < 1e-6 * size) return result
  let other = 0
  for (const side of sides) for (let i = 0; i < size; i++) other += side[from + i]! ** 2
  for (let offset = 0; offset < count; offset++) {
    const at = from + offset
    let together = 0
    for (let k = 0; k < sides.length; k++) {
      const [one, side] = [wanted[k]!, sides[k]!]
      for (let i = 0; i < size; i++) together += one[i]! * side[at + i]!
      other += side[at + size]! ** 2 - side[at]! ** 2
    }
    // `other` has already moved to the next place.
    const here = sides.reduce((sum, side) => sum - side[at + size]! ** 2 + side[at]! ** 2, other)
    result[offset] = together / Math.sqrt(energy * Math.max(here, 1e-9 * size))
  }
  return result
}

function best(scores: Float64Array, score: (likeness: number, offset: number) => number): number {
  let [found, highest] = [0, -Infinity]
  for (const [offset, value] of scores.entries()) {
    const one = score(value, offset)
    if (one > highest) [found, highest] = [offset, one]
  }
  return found
}

function slowed(track: Track, factor: number, length: number): Track {
  /** The middle of each window, in the sound before. Each depends on the one before it. */
  const middles = [0]
  // The last windows stay inside the sound, or its end would be stretched into silence.
  const end = Math.max(0, track.length - HOP)
  const nominal = (window: number) => Math.min(end, Math.round(window * HOP * factor))

  async function findMore(count: number): Promise<void> {
    let rested = performance.now()
    while (middles.length < count) {
      // Starting far into a long slow part takes a while, and the page has to stay usable.
      if (performance.now() - rested > 10) {
        await aMoment()
        rested = performance.now()
      }
      const [first, last] = [middles.length, Math.min(count, middles.length + BATCH)]
      const start = nominal(first - 1) - REACH - HOP
      const { left, right } = await stretch(track, start, nominal(last - 1) + REACH + HOP + COARSE)
      const sides = [left, right]
      for (let window = first; window < last; window++) {
        // What would come next if the window before went on.
        const next = middles[window - 1]! - start
        const wanted = sides.map((side) => side.subarray(next, next + HOP))
        // The same length of sound, ending at each possible middle.
        const from = nominal(window) - SEARCH - HOP - start
        const places = 2 * SEARCH / COARSE + 1
        const alike = likeness(wanted.map((side) => averages(side, 0, HOP / COARSE)),
          sides.map((side) => averages(side, from, places + HOP / COARSE)), 0, places)
        // Of places that are equally good, the nearest, and then the best one next to it.
        let rough = best(alike, (value, offset) => value - 0.01 * Math.abs(offset * COARSE / SEARCH - 1))
        while (alike[rough + 1]! > alike[rough]!) rough++
        while (alike[rough - 1]! > alike[rough]!) rough--
        const around = Math.max(0, rough * COARSE - COARSE + 1)
        const fine = likeness(wanted, sides, from + around, 2 * COARSE - 1)
        const found = around + (fine.every((value) => value === 0)
          ? rough * COARSE - around : best(fine, (value) => value))
        middles.push(from + found + HOP + start)
      }
    }
  }
  // Reads may overlap, and windows have to be found in order.
  let finding = Promise.resolve()
  const find = (count: number) => {
    const found = finding.then(() => findMore(count))
    finding = found.catch(() => {})
    return found
  }

  return {
    length: samples(length),
    async read(from, to) {
      const result = silence(to - from)
      const [first, last] = [Math.floor(from / HOP), Math.floor((to - 1) / HOP) + 1]
      await find(last + 1)
      for (let batch = first; batch <= last; batch += BATCH) {
        const next = Math.min(last + 1, batch + BATCH)
        const start = middles[batch]! - HOP
        const wide = await stretch(track, Math.min(start, nominal(batch) - REACH - HOP),
          nominal(next - 1) + REACH + HOP)
        const zero = Math.min(start, nominal(batch) - REACH - HOP)
        for (let window = batch; window < next; window++) {
          const [middle, at] = [middles[window]! - zero, window * HOP - from]
          for (let i = Math.max(1 - HOP, -at); i < Math.min(HOP, to - from - at); i++) {
            const weight = HALF_WINDOW[Math.abs(i)]!
            result.left[at + i]! += weight * wide.left[middle + i]!
            result.right[at + i]! += weight * wide.right[middle + i]!
          }
        }
      }
      return result
    },
  }
}

// Putting it together

function added(track: Track, music: Track): Track {
  return {
    length: music.length,
    async read(from, to) {
      const [sum, more] = await Promise.all([stretch(track, from, to), music.read(from, to)])
      for (let i = 0; i < to - from; i++) {
        sum.left[i]! += more.left[i]!
        sum.right[i]! += more.right[i]!
      }
      return sum
    },
  }
}

/** Tracks one after another, each at its place. */
function joined(tracks: (Track | null)[], starts: number[], length: number): Track {
  return {
    length,
    async read(from, to) {
      const whole = silence(to - from)
      for (const [i, track] of tracks.entries()) {
        const [start, end] = [starts[i]!, starts[i + 1] ?? length]
        const [first, last] = [Math.max(from, start), Math.min(to, end)]
        if (track && first < last)
          place(whole, await stretch(track, first - start, last - start), first - from)
      }
      return whole
    },
  }
}

/** Slow motion for a part: what is before and after it stays as it is. */
function partSlowed(track: Track, factor: number, length: number, part: Range): Track {
  const [from, to] = [samples(part.start), samples(part.end)]
  const piece = (start: number, end: number): Track => ({
    length: end - start, read: (first, last) => stretch(track, start + first, start + last),
  })
  const lasting = (part.end - part.start) / factor
  return joined([piece(0, from), slowed(piece(from, to), factor, lasting),
    piece(to, Math.max(to, track.length))], [0, from, samples(part.start + lasting)], samples(length))
}

/** Works out the sound of a clip. Nothing is read until it is asked for. */
export function prepareSound(plan: Pick<RenderPlan, 'duration' | 'sound'>, read: SoundReader,
  pieces = new Pieces()): ClipSound {
  let skipsDenoise = false

  function apply(track: Track | null, changes: readonly SoundChange[]): Track | null {
    for (const change of changes) {
      switch (change.type) {
        case 'mute': {
          const { part } = change
          // Silent up to the edges, so that nothing is heard between two in a row.
          const quiet = part && shareOf(part, 1)
          track = track && quiet ? louder(track, (at) => 1 - quiet(at)) : null
          break
        }
        case 'music': {
          const { mediaId, volume, length } = change
          const music = louder(file(mediaId, 0, length, read, pieces), () => volume)
          track = track ? limited(added(track, music), MIX_LIMIT) : music
          break
        }
        case 'slow': {
          const { factor, length, part } = change
          track &&= part ? partSlowed(track, factor, length, part) : slowed(track, factor, length)
          break
        }
        case 'volume': {
          const { amount, part } = change
          const turned = (one: Track) => amount > 1 ? limited(louder(one, () => amount), VOLUME_LIMIT)
            : louder(one, () => amount)
          track &&= part ? partly(track, part, turned) : turned(track)
          break
        }
        case 'fade-out': {
          const [start, length] = [change.start * SAMPLE_RATE, change.length * SAMPLE_RATE]
          track &&= louder(track, (at) => Math.min(1, Math.max(0, 1 - (at - start) / length)))
          break
        }
        case 'denoise': skipsDenoise ||= track !== null; break
      }
    }
    return track
  }

  const { parts, changes } = plan.sound
  const starts: number[] = []
  let total = 0
  for (const { duration } of parts) {
    starts.push(samples(total))
    total += duration
  }
  const tracks = parts.map(({ mediaId, start, length, changes: own }: SoundPart) =>
    apply(mediaId === null ? null : file(mediaId, start, length, read, pieces), own))
  // Without any sound there is nothing for music to be mixed with.
  const all = tracks.some((track) => track) ? joined(tracks, starts, samples(total)) : null
  const clip = apply(all, changes)
  return {
    duration: plan.duration, skipsDenoise,
    read: (start, end) => stretch(clip, samples(start), samples(end)),
  }
}

// Files

/** The first two sides of something decoded. Mono goes to both sides in full. */
export function stereoOf(sound: Pick<AudioBuffer, 'numberOfChannels' | 'getChannelData'>): Stereo {
  const left = sound.getChannelData(0) as Float32Array<ArrayBuffer>
  const right = sound.numberOfChannels > 1 ? sound.getChannelData(1) as Float32Array<ArrayBuffer> : left
  return { left, right }
}

/**
 * Decodes a music file, and returns a reader for it. Only possible in a page, not in a worker.
 * All of it is kept, about 23 MB a minute. Throws CantUse with the file's name.
 */
export async function openMusic(music: Blob): Promise<(start: number, end: number) => Promise<Stereo>> {
  const name = music instanceof File ? music.name : 'the music'
  if (!music.size) throw new CantUse(name, 'empty')
  const bytes = await music.arrayBuffer()
  const decoded = await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(bytes)
    .catch((cause: unknown) => { throw new CantUse(name, 'sound-format', { cause }) })
  const { left, right } = stereoOf(decoded)
  const channels = decoded.numberOfChannels
  // As advanced/graph.py: of surround sound, the front, with the center on both sides.
  if (channels === 3 || channels > 4) {
    const center = decoded.getChannelData(2)
    for (let i = 0; i < center.length; i++) {
      left[i]! += center[i]!
      right[i]! += center[i]!
    }
  }
  return async (start, end) => {
    const [from, to] = [samples(start), samples(end)]
    const whole = silence(to - from)
    place(whole, { left, right }, -from)
    return whole
  }
}
