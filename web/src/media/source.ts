import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  EncodedPacketSink,
  Input,
  type InputAudioTrack,
  type InputTrack,
  type InputVideoTrack,
  Mp4InputFormat,
  QuickTimeInputFormat,
  type VideoSample,
  VideoSampleSink,
} from 'mediabunny'

/** The sound Studio works in, whatever the recording has. */
export const SOUND = { rate: 48_000, channels: 2 }

/** Decoding begins a little early, because the first AAC piece after a jump is incomplete. */
const LEAD_IN = 0.1
/** How many gaps in a row to go back over. */
const MOST_GAPS = 100

/**
 * Why a file can't be opened: it has nothing in it; it stops before anything can be shown, or
 * its contents make no sense; this browser can't decode its picture; or it has no picture.
 */
export type CantOpenReason = 'empty' | 'damaged' | 'picture-format' | 'not-a-video'
export class CantOpen extends Error {
  override name = 'CantOpen'
  readonly reason: CantOpenReason
  constructor(reason: CantOpenReason, options?: ErrorOptions) {
    super(`can't open this file: ${reason}`, options)
    this.reason = reason
  }
}

/** Why a font or a music file can't be used. `file` is its name. */
export type CantUseProblem = 'empty' | 'damaged' | 'sound-format'
export class CantUse extends Error {
  override name = 'CantUse'
  readonly file: string
  readonly problem: CantUseProblem
  constructor(file: string, problem: CantUseProblem, options?: ErrorOptions) {
    super(`can't use ${file}: ${problem}`, options)
    this.file = file
    this.problem = problem
  }
}

/**
 * A recording on this computer. Only the parts that are needed are read into memory.
 *
 * Time 0 is what it is for ffmpeg, and so for scripts: when the earliest picture or sound starts.
 */
export class Recording {
  readonly #input: Input
  readonly #frames: VideoSampleSink
  readonly #sound: InputAudioTrack | null
  /** Times in the file: our time 0, and the start of the first picture and end of the last. */
  readonly #zero: number
  readonly #first: number
  readonly #end: number
  readonly width: number
  readonly height: number
  readonly fps: number
  /** Seconds from 0 to the end of the picture, never past the length the file states. */
  readonly duration: number
  readonly hasAudio: boolean
  /** How many ticks a second the file counts its picture's times in: 1000 in an MKV. */
  readonly timescale: number
  /** False if this browser can't decode the sound. The command line still can. */
  readonly canPlaySound: boolean

  private constructor(input: Input, video: InputVideoTrack, sound: InputAudioTrack | null, facts: {
    width: number; height: number; fps: number; duration: number; timescale: number
    zero: number; first: number; end: number; canPlaySound: boolean
  }) {
    this.#input = input
    this.#frames = new VideoSampleSink(video)
    this.#sound = facts.canPlaySound ? sound : null
    this.#zero = facts.zero
    this.#first = facts.first
    this.#end = facts.end
    this.width = facts.width
    this.height = facts.height
    this.fps = facts.fps
    this.duration = facts.duration
    this.timescale = facts.timescale
    this.hasAudio = sound !== null
    this.canPlaySound = facts.canPlaySound
  }

  /** Add this to a time to get the same moment in a <video>, whose clock is that of the file. */
  get playerOffset(): number {
    return this.#zero
  }

  /** Throws CantOpen. A file whose sound can't be decoded opens without it. */
  static async open(file: Blob): Promise<Recording> {
    if (!file.size) throw new CantOpen('empty')
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
    try {
      if (!(await input.canRead())) throw new CantOpen('not-a-video')
      const tracks = await input.getTracks()
      const video = await input.getPrimaryVideoTrack()
      if (!video) throw new CantOpen(tracks.length ? 'not-a-video' : 'damaged')
      if (!(await video.canDecode())) throw new CantOpen('picture-format')
      const first = await video.getFirstTimestampOrNull()
      if (first === null) throw new CantOpen('damaged')
      const sound = await input.getPrimaryAudioTrack()
      const [width, height, rate, end, stated, zero, canPlaySound, timescale] = await Promise.all([
        video.getDisplayWidth(),
        video.getDisplayHeight(),
        video.computeFrameRateMetrics(),
        video.computeDuration(),
        input.getDurationFromMetadata(),
        startOf(input, tracks),
        sound ? sound.canDecode() : false,
        video.getTimeResolution(),
      ])
      const duration = Math.min(end, stated ?? Infinity) - zero
      return new Recording(input, video, sound, {
        width, height, fps: rate.bestGuessFrameRate, duration, zero, first, end, canPlaySound,
        timescale,
      })
    } catch (error) {
      input.dispose()
      throw error instanceof CantOpen ? error : new CantOpen('damaged', { cause: error })
    }
  }

  /**
   * One frame, counted from 0 at the start of the file. Before the first picture that is the
   * first one, and after the last it is null. The caller closes it.
   */
  async frame(number: number): Promise<VideoSample | null> {
    for await (const frame of this.frames(number, 1)) return frame
    return null
  }

  /** Frames in a row, decoding each only once. The caller closes them. */
  async *frames(first: number, count: number): AsyncGenerator<VideoSample | null, void, unknown> {
    const times: number[] = []
    for (let number = first; number < first + count; number++) {
      const time = this.#middleOf(number)
      if (time >= this.#end) break
      times.push(Math.max(this.#first, time))
    }
    yield* this.#frames.samplesAtTimestamps(times)
    for (let missing = times.length; missing < count; missing++) yield null
  }

  /**
   * The frames with these numbers, lowest first, for previews and saved videos. A plan can ask
   * for frames after the recording's last one, and then the last one stays, as in ffmpeg. The
   * caller closes each, also when the same one comes again. Different numbers are only asked for a
   * few frames ahead, so they can depend on how far playing has come. The same one again is asked
   * for at once, so there must be an end to that. `signal` stops the decoder at
   * once, and then no more frames come.
   */
  async *heldFrames(numbers: Iterable<number>, signal?: AbortSignal): AsyncGenerator<VideoSample, void, unknown> {
    const timeOf = (number: number) => Math.max(this.#first, this.#middleOf(number))
    const times = function* () { for (const number of numbers) yield timeOf(number) }
    let last: VideoSample | null = null
    const samples = this.#frames.samplesAtTimestamps(times())
    const stop = () => { void samples.return() }
    signal?.addEventListener('abort', stop)
    try {
      if (signal?.aborted) return
      for await (const sample of samples) {
        const shown: VideoSample | null = sample ?? last
        if (!shown) throw new CantOpen('damaged')
        const kept = shown.clone()
        last?.close()
        last = kept
        yield sample ?? kept.clone()
      }
    } finally {
      signal?.removeEventListener('abort', stop)
      last?.close()
    }
  }

  /**
   * MKV keeps times in whole milliseconds, so frame 1 at 60 fps is stored at 17 ms and
   * asking for 16.67 ms would give frame 0. The middle of a frame is never in doubt.
   */
  #middleOf(number: number): number {
    return this.#zero + (number + 0.5) / this.fps
  }

  /** The sound between two moments in seconds, as 48 kHz stereo. Silence where there is none. */
  async sound(start: number, end: number): Promise<AudioBuffer> {
    const mixer = new OfflineAudioContext({
      numberOfChannels: SOUND.channels,
      length: Math.round((end - start) * SOUND.rate),
      sampleRate: SOUND.rate,
    })
    if (!this.#sound) return mixer.startRendering()

    start += this.#zero
    end += this.#zero
    const from = await beforeGaps(this.#sound, start - LEAD_IN)
    const [rate, channels, grid, stored] = await Promise.all([
      this.#sound.getSampleRate(), this.#sound.getNumberOfChannels(),
      this.#sound.getFirstTimestampOrNull(), storedTimes(this.#sound, from - ROUNDING, end),
    ])
    const pieces: Piece[] = []
    const sink = new AudioSampleSink(this.#sound)
    for await (const sample of sink.samples(from, end)) {
      using piece = sample
      pieces.push({
        timestamp: piece.timestamp,
        channels: Array.from({ length: channels }, (_, channel) => {
          const data = new Float32Array(piece.numberOfFrames)
          piece.copyTo(data, { planeIndex: channel, format: 'f32-planar' })
          return data
        }),
      })
    }
    useStoredTimes(pieces, stored, rate)
    // Between two samples of the file, unless they need no converting.
    const exact = start * rate
    const first = rate === SOUND.rate ? Math.round(exact) : Math.floor(exact + 1e-6)
    const offset = rate === SOUND.rate ? 0 : Math.max(0, exact - first) / rate
    const length = Math.ceil((end - start) * rate) + 1
    const buffer = new AudioBuffer({ numberOfChannels: channels, length, sampleRate: rate })
    const joined = joinSound(pieces, {
      start: first / rate, length, rate, channels, ...(grid !== null && { grid }),
    })
    for (const [channel, data] of joined.entries()) buffer.copyToChannel(data, channel)
    // This converts the sample rate, and plays mono on both sides in full.
    const player = new AudioBufferSourceNode(mixer, { buffer })
    player.connect(mixer.destination)
    player.start(0, offset)
    return mixer.startRendering()
  }

  close() {
    this.#input.dispose()
  }
}

/** When a file starts, in its own times, as ffmpeg's start_time. */
async function startOf(input: Input, tracks: readonly InputTrack[]): Promise<number> {
  const format = await input.getFormat()
  const isMp4 = format instanceof Mp4InputFormat || format instanceof QuickTimeInputFormat
  const starts = await Promise.all(tracks.map(async (track) => {
    if (!track.isVideoTrack() && !track.isAudioTrack()) return Infinity
    const first = await track.getFirstTimestampOrNull()
    if (first === null) return Infinity
    // An MP4 marks what comes before 0 as not to be played.
    if (isMp4) return Math.max(0, first)
    // Sound begins with a piece that only prepares the decoder.
    return track.isAudioTrack() ? first + (await track.getPreRollDuration() ?? 0) : first
  }))
  const start = Math.min(...starts)
  // Times are kept in milliseconds, so this can be a third of one off.
  return Math.abs(start) < 0.001 ? 0 : start
}

/**
 * The times in the file of the pieces of sound from the one at `start` on, up to `end`, and of
 * so many `more` after that.
 */
async function storedTimes(sound: InputAudioTrack, start: number, end: number, more = 0): Promise<number[]> {
  const packets = new EncodedPacketSink(sound)
  const options = { metadataOnly: true }
  const first = await packets.getPacket(start, options) ?? await packets.getFirstPacket(options)
  const times: number[] = []
  if (!first) return times
  for await (const { timestamp } of packets.packets(first, undefined, options)) {
    if (timestamp >= end && more-- <= 0) break
    times.push(timestamp)
  }
  return times
}

/**
 * Where to start decoding for sound from `start` on. Mediabunny begins some pieces earlier, and
 * if there is a gap among those it doesn't notice, so that everything after it is misplaced.
 * This goes back to where the sound has no gap for a while.
 */
async function beforeGaps(sound: InputAudioTrack, start: number): Promise<number> {
  // Some decoders need this much sound before they are right, so it starts that much earlier.
  const before = (await sound.getPreRollDuration() ?? 0) + LEAD_IN
  let from = start
  for (let tries = 0; tries < MOST_GAPS; tries++) {
    const near = await storedTimes(sound, from - before, from + LEAD_IN, 1)
    const steps = near.slice(1).map((time, i) => time - near[i]!)
    const step = Math.min(...steps)
    const whole = steps.every((one) => one - step <= ROUNDING)
    // At the beginning of the sound there is nothing earlier.
    if (!near.length || near[0]! > from || (whole && near.length > 3)) return from
    from = near[0]! - before
  }
  // Not gaps, then, but a format whose pieces all have different lengths.
  return start
}

/**
 * Mediabunny adds up lengths from the first piece it decodes, which hides how the file rounds
 * times, and gaps shorter than a piece. This puts the file's own times back.
 */
function useStoredTimes(pieces: Piece[], stored: readonly number[], rate: number): void {
  const first = pieces[0]
  if (!first || !stored.length) return
  let skipped = 0
  for (const [i, time] of stored.entries())
    if (Math.abs(time - first.timestamp) < Math.abs(stored[skipped]! - first.timestamp)) skipped = i
  const size = Math.max(...pieces.map((piece) => piece.channels[0]!.length))
  // Each piece of the file has become one here, except in some rare formats.
  const regular = stored.filter((time, i) => i > 0 && Math.abs(time - stored[i - 1]! - size / rate) < ROUNDING)
  if (pieces.length < stored.length - skipped || regular.length < stored.length / 2) return
  // Past a gap it can't see, Mediabunny goes on for too long.
  pieces.length = stored.length - skipped
  for (const [i, piece] of pieces.entries()) {
    // The decoder may leave out the beginning of the very first one.
    const missing = i ? 0 : size - piece.channels[0]!.length
    piece.timestamp = stored[skipped + i]! + missing / rate
  }
}

type Piece = { timestamp: number; channels: Float32Array[] }

/** Stored times are off by at most a millisecond. If they differ by more than this, it's a gap. */
const ROUNDING = 0.002
/**
 * Sound this close to a whole number of pieces after the first one belongs exactly there: the
 * first one's time and these may each be half a millisecond off.
 */
const NEAR_GRID = 0.0011

/**
 * Lays decoded pieces of sound out from `start`. Stored times are rounded, so pieces that
 * nearly touch are joined exactly; placing each at its own time would click between them.
 *
 * Where they go must not depend on which piece comes first here, or two stretches of the same
 * sound would not fit together. So they go a whole number of pieces after `grid`, the time of
 * the file's first piece. After a gap they may not fit there, and then all their times together
 * say where they go.
 */
export function joinSound(
  pieces: Iterable<Piece>,
  { start, length, rate, channels, grid }:
    { start: number; length: number; rate: number; channels: number; grid?: number },
): Float32Array<ArrayBuffer>[] {
  const joined = Array.from({ length: channels }, () => new Float32Array(length))
  const origin = Math.round(start * rate)

  let run: Piece[] = []
  /** Where the run would start according to each of its pieces: the lowest and the highest. */
  let [low, high, size] = [Infinity, -Infinity, 0]
  const placeRun = () => {
    let at = (low + high) / 2
    const step = run[0]?.channels[0]?.length ?? 0
    // Only the last piece may have another length.
    if (grid !== undefined && step && run.every((piece, i) =>
      i === run.length - 1 || piece.channels[0]!.length === step)) {
      const nearest = Math.round(grid * rate) + Math.round((at - grid * rate) / step) * step
      if (Math.abs(nearest - at) <= NEAR_GRID * rate) at = nearest
    }
    let next = Math.round(at) - origin
    for (const piece of run) {
      const count = piece.channels[0]?.length ?? 0
      const from = Math.max(0, -next)
      const to = Math.min(count, length - next)
      if (from < to)
        for (const [channel, data] of piece.channels.entries())
          joined[channel]?.set(data.subarray(from, to), next + from)
      next += count
    }
  }
  for (const piece of pieces) {
    let at = piece.timestamp * rate - size
    if (Math.max(high, at) - Math.min(low, at) > ROUNDING * rate) {
      placeRun()
      run = []
      ;[low, high, size] = [Infinity, -Infinity, 0]
      at = piece.timestamp * rate
    }
    run.push(piece)
    low = Math.min(low, at)
    high = Math.max(high, at)
    size += piece.channels[0]?.length ?? 0
  }
  placeRun()
  return joined
}
