import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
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
    const rate = await this.#sound.getSampleRate()
    const channels = await this.#sound.getNumberOfChannels()
    const pieces: Piece[] = []
    const sink = new AudioSampleSink(this.#sound)
    for await (const sample of sink.samples(start - LEAD_IN, end)) {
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
    const length = Math.ceil((end - start) * rate)
    const buffer = new AudioBuffer({ numberOfChannels: channels, length, sampleRate: rate })
    for (const [channel, data] of joinSound(pieces, { start, length, rate, channels }).entries())
      buffer.copyToChannel(data, channel)
    // This converts the sample rate, and plays mono on both sides in full.
    const player = new AudioBufferSourceNode(mixer, { buffer })
    player.connect(mixer.destination)
    player.start()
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

type Piece = { timestamp: number; channels: Float32Array[] }

/**
 * Lays decoded pieces of sound out from `start`. Stored times are rounded, so pieces that
 * nearly touch are joined exactly; placing each at its own time would click between them.
 */
export function joinSound(
  pieces: Iterable<Piece>,
  { start, length, rate, channels }: { start: number; length: number; rate: number; channels: number },
): Float32Array<ArrayBuffer>[] {
  const joined = Array.from({ length: channels }, () => new Float32Array(length))
  const tolerance = 0.002 * rate
  let next = -Infinity
  for (const piece of pieces) {
    let at = Math.round((piece.timestamp - start) * rate)
    if (Math.abs(at - next) <= tolerance) at = next
    const size = piece.channels[0]?.length ?? 0
    const from = Math.max(0, -at)
    const to = Math.min(size, length - at)
    if (from < to)
      for (const [channel, data] of piece.channels.entries())
        joined[channel]?.set(data.subarray(from, to), at + from)
    next = at + size
  }
  return joined
}
