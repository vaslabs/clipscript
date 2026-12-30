/** Plays the sound of a clip, for the preview. What is heard is the clock for the picture. */
import { type ClipSound, SAMPLE_RATE, type Stereo } from './sound.ts'

/** Seconds of sound that are worked out at a time. */
const CHUNK = 0.5
/** Sound handed over ahead of time. Even a page in the background gets a turn every second. */
const AHEAD = 3
const REST = 200
/** From handing over a sound to hearing it, so that its beginning isn't lost. */
const SOON = 0.03
/** Stops and starts in the middle of a wave would click. */
const FADE = 0.006

const samples = (seconds: number) => Math.round(seconds * SAMPLE_RATE)

/** One version of the clip's sound, being played. An edit replaces it with another. */
class Strand {
  readonly sound: ClipSound
  readonly #audio: AudioContext
  readonly #volume: GainNode
  readonly #playing = new Set<AudioBufferSourceNode>()
  /** When sample 0 of the clip is or would have been played, in samples of the context. */
  zero: number
  /** The sample of the clip up to which it was handed over. */
  until: number
  stopped = false

  /** It starts softly at `when`, in samples of the context, unless that is the clip's start. */
  constructor(audio: AudioContext, output: AudioNode, sound: ClipSound, from: number, when: number) {
    this.#audio = audio
    this.sound = sound
    this.until = from
    this.zero = when - from
    this.#volume = new GainNode(audio)
    this.#volume.connect(output)
    if (!from) return
    this.#volume.gain.setValueAtTime(0, when / SAMPLE_RATE)
    this.#volume.gain.linearRampToValueAtTime(1, when / SAMPLE_RATE + FADE)
  }

  /** Plays the rest of this chunk, which starts at sample `from` of the clip. */
  add({ left, right }: Stereo, from: number): void {
    const skipped = this.until - from
    const when = this.until + this.zero
    const length = left.length - skipped
    if (length <= 0) return
    const buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: SAMPLE_RATE })
    buffer.copyToChannel(left.subarray(skipped), 0)
    buffer.copyToChannel(right.subarray(skipped), 1)
    const node = new AudioBufferSourceNode(this.#audio, { buffer })
    node.connect(this.#volume)
    node.addEventListener('ended', () => {
      this.#playing.delete(node)
      node.disconnect()
      if (this.stopped && !this.#playing.size) this.#volume.disconnect()
    })
    this.#playing.add(node)
    node.start(when / SAMPLE_RATE)
    this.until += length
  }

  /** Fades out from a time of the context on. */
  stop(at: number): void {
    this.stopped = true
    this.#volume.gain.setValueAtTime(1, at)
    this.#volume.gain.linearRampToValueAtTime(0, at + FADE)
    for (const node of this.#playing) node.stop(at + FADE)
    if (!this.#playing.size) this.#volume.disconnect()
  }
}

export class Voice {
  readonly #audio: AudioContext
  readonly #output: AudioNode
  #strand: Strand | null = null
  /** By how many samples the clip was moved by edits that aren't heard yet. */
  #moved = 0
  #heard = 0
  /** Counts starts and stops, so that a slow one can't come back later. */
  #turn = 0
  #edits = 0

  constructor(audio: AudioContext, output: AudioNode) {
    // At any other rate every chunk would be converted by itself, and click where they meet.
    if (audio.sampleRate !== SAMPLE_RATE)
      throw new RangeError(`the preview needs an AudioContext with sampleRate ${SAMPLE_RATE}`)
    this.#audio = audio
    this.#output = output
  }

  #samplesFromNow(seconds: number): number {
    return Math.ceil((this.#audio.currentTime + seconds) * SAMPLE_RATE)
  }

  /**
   * Plays from a time of the clip on. True once it does, and false if it was stopped before.
   * Call `resume` on the context during the click or key press.
   */
  async start(sound: ClipSound, at: number): Promise<boolean> {
    this.stop()
    const turn = this.#turn
    const from = samples(at)
    const chunk = await sound.read(at, at + CHUNK)
    if (turn === this.#turn && this.#audio.state !== 'running') await this.#audio.resume()
    if (turn !== this.#turn) return false
    const when = this.#samplesFromNow(SOON)
    this.#moved = 0
    this.#heard = at
    const strand = new Strand(this.#audio, this.#output, sound, from, when)
    strand.add(chunk, from)
    this.#strand = strand
    void this.#continue(strand)
    return true
  }

  async #continue(strand: Strand): Promise<void> {
    const end = samples(strand.sound.duration)
    while (!strand.stopped && strand.until < end) {
      if (strand.until + strand.zero > this.#samplesFromNow(AHEAD)) {
        await new Promise((resolve) => { setTimeout(resolve, REST) })
        continue
      }
      const from = strand.until
      const chunk = await strand.sound.read(from / SAMPLE_RATE, from / SAMPLE_RATE + CHUNK)
      if (strand.stopped) return
      // If this comes too late, the clock waits, so that nothing is left out.
      strand.zero = Math.max(strand.zero, this.#samplesFromNow(0.005) - from)
      strand.add(chunk, from)
    }
  }

  /**
   * Goes on with another version of the sound, without a gap. What is heard now is `later` seconds
   * further on in it than in the one before. `now` says so at once.
   */
  async replace(sound: ClipSound, later = 0): Promise<void> {
    this.#moved += samples(later)
    this.#heard += later
    const [turn, edit] = [this.#turn, ++this.#edits]
    for (let length = 2 * CHUNK; ; length *= 2) {
      const old = this.#strand
      if (!old) return
      const from = this.#samplesFromNow(SOON) - old.zero + this.#moved
      const at = from / SAMPLE_RATE
      const chunk = await sound.read(at, at + length)
      if (turn !== this.#turn || edit !== this.#edits) return
      const next = Math.max(from, this.#samplesFromNow(SOON) - old.zero + this.#moved)
      // Reading took so long that this was over before it came.
      if (next > from + samples(length - CHUNK / 2)) continue
      const when = next + old.zero - this.#moved
      const strand = new Strand(this.#audio, this.#output, sound, next, when)
      strand.add(chunk, from)
      this.#moved = 0
      old.stop(when / SAMPLE_RATE)
      this.#strand = strand
      void this.#continue(strand)
      return
    }
  }

  /** The time of the clip that is heard at this moment, in seconds. Null if nothing is played. */
  now(): number | null {
    if (!this.#strand) return null
    const { currentTime, outputLatency, baseLatency } = this.#audio
    const { contextTime = 0, performanceTime = 0 } = this.#audio.getOutputTimestamp()
    const passed = contextTime + (performance.now() - performanceTime) / 1000
    const heard = Math.min(currentTime,
      contextTime > 0 ? passed : currentTime - (outputLatency || baseLatency || 0))
    // While sound is missing, time stands still. It never goes back.
    const time = Math.min(heard - this.#strand.zero / SAMPLE_RATE, this.#strand.until / SAMPLE_RATE)
      + this.#moved / SAMPLE_RATE
    this.#heard = Math.max(this.#heard, time)
    return this.#heard
  }

  stop(): void {
    this.#turn++
    this.#strand?.stop(this.#audio.currentTime)
    this.#strand = null
  }
}
