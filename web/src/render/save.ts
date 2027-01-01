/* oxlint-disable unicorn/require-post-message-target-origin -- that is for windows, not workers */
/**
 * Saves a clip as an MP4, without anything leaving this computer.
 *
 * It either makes the whole video, right in every frame, or none at all and says why. It never
 * writes to a file of the person, and never deletes any file.
 */
import {
  AudioSample, AudioSampleSource, BufferTarget, canEncodeAudio, EncodedPacket,
  EncodedVideoPacketSource, Mp4OutputFormat, Output, StreamTarget, type StreamTargetChunk,
} from 'mediabunny'
import { Recording } from '../media/source.ts'
import type { Font } from '../model/fonts.ts'
import type { Id, Project } from '../model/project.ts'
import type { Problem } from './draw.ts'
import { planClip, type RenderPlan, silences, type SoundPlan } from './plan.ts'
import { recordingsIn } from './preview.ts'
import type { FromWorker, PictureJob, ToWorker } from './save.worker.ts'
import SaveWorker from './save.worker.ts?worker&inline'
import { type ClipSound, prepareSound, SAMPLE_RATE, type Stereo, stereoOf } from './sound.ts'

/** Seconds. Longer clips are for the command line. */
export const LONGEST = 600
/** Bytes that a video may have if it has to stay in memory. */
export const MOST_IN_MEMORY = 500e6

export type SaveRequest = {
  project: Project
  clipId: Id
  /** By their ids in the project. */
  files: {
    recordings: ReadonlyMap<Id, Blob>
    logos: ReadonlyMap<Id, Blob>
    /** What `openMusic` returns. */
    music: ReadonlyMap<Id, (start: number, end: number) => Promise<Stereo>>
  }
  /** The bytes of Montserrat Bold. */
  font: ArrayBuffer
  /** Those of the other fonts that its texts use. */
  fonts?: ReadonlyMap<Font, ArrayBuffer>
  /**
   * A new, empty file in the browser's own storage (OPFS), for the video to be downloaded from.
   * Any other is refused untouched. Whoever made it also deletes it. Null keeps the video in memory.
   */
  target: FileSystemFileHandle | null
}

/** Something that has to be put right before this clip can be saved. */
export type SaveProblem = Problem
  /** The clip has no cuts, or something in it doesn't make sense. */
  | { type: 'clip'; message: string }
  /** It is missing, or can't be read. */
  | { type: 'recording'; mediaId: Id }
  /** A song that is missing, or a recording whose sound this browser can't play. */
  | { type: 'sound'; mediaId: Id }
  /** The recording has less than a cut needs. Seconds. */
  | { type: 'too-short'; mediaId: Id; duration: number; end: number }
  | { type: 'too-long'; duration: number }
  /** Only without a target. */
  | { type: 'too-big'; bytes: number }
  /** This browser can't write H.264 in this size, or AAC. */
  | { type: 'picture-encoder' }
  | { type: 'sound-encoder' }

export type SaveCheck = {
  /** Empty if it can be saved. */
  problems: readonly SaveProblem[]
  /** Noise removal would be missing in the video. Ask before starting. */
  skipsDenoise: boolean
  /** The rest is 0 if the clip makes no sense. Seconds. */
  duration: number
  frameCount: number
  width: number
  height: number
  /** About how large the file gets. It can be much smaller if little moves. */
  bytes: number
}

export type SaveProgress = {
  /** `finishing` takes a moment for a long video, and can't be cancelled any more. */
  stage: 'preparing' | 'saving' | 'finishing'
  /** Finished frames. They start again from 0 if the browser's graphics stopped. */
  frames: number
  frameCount: number
  /** Null until it can be told. */
  secondsLeft: number | null
}

export type WhyNotSaved =
  | { type: 'cancelled' }
  | { type: 'problems'; problems: readonly SaveProblem[] }
  /** One of the files was moved, changed or deleted, or its disk was taken out. */
  | { type: 'file-changed'; mediaId: Id }
  | { type: 'file-damaged'; mediaId: Id }
  /** Reading it neither works nor fails, as with a disk or a network that hangs. */
  | { type: 'file-silent'; mediaId: Id }
  | { type: 'disk-full' }
  | { type: 'cant-write' }
  /** The target is a file of the person, or has something in it. It was not touched. */
  | { type: 'not-ours' }
  /** The browser's graphics stopped again and again. */
  | { type: 'graphics' }
  | { type: 'picture-encoder' }
  | { type: 'sound-encoder' }
  /** Nothing happened any more for a minute. */
  | { type: 'stuck' }
  /** This should not happen. The details are in the console. */
  | { type: 'unknown' }

export type SaveResult =
  /** `video` is complete. It is the target's file, or in memory if there was none. */
  | { saved: true; video: Blob; bytes: number }
  /** `message` says it in plain words. */
  | { saved: false; why: WhyNotSaved; message: string }

export type SaveOptions = {
  onProgress?(progress: SaveProgress): void
  /** Aborting it cancels. */
  signal?: AbortSignal
  /** Milliseconds without any progress until it gives up. */
  patience?: number
}

const AUDIO_BITRATE = 192_000
/** Seconds of sound that are mixed at a time. */
const SOUND_PIECE = 1
/** Seconds that sound and picture may be ahead of each other. Until then, both stay in memory. */
const SOUND_AHEAD = 2
const PICTURES_AHEAD = 4
/** Written to the disk at once. */
const WRITE_SIZE = 4 * 2 ** 20
/** How often it starts again if the browser's graphics stop. */
const MOST_RESTARTS = 3
const PATIENCE = 60_000
const WATCH_TURNS = 6
/** Milliseconds that a file may take to answer when it is only looked at. */
const MOST_WAIT = 10_000
/** Time left is judged by the last so many milliseconds. */
const JUDGED_OVER = 10_000
const LEAST_JUDGED = 1500
const REPORT_EVERY = 100

/** 12 Mbps for 1080p60, and in proportion for others. */
function bitrateOf({ width, height, fps }: RenderPlan): number {
  return Math.round(Math.max(4e6, 12e6 * width * height * fps[0] / fps[1] / (1920 * 1080 * 60)))
}

const bytesOf = (plan: RenderPlan) =>
  Math.round((bitrateOf(plan) + (plan.sound.hasSound ? AUDIO_BITRATE : 0)) / 8 * plan.duration * 1.01)

/** The recordings and songs that are really heard. What is muted afterwards isn't needed. */
export function heardIn({ parts, changes }: SoundPlan): Set<Id> {
  return new Set(heardAfter(parts.flatMap((part) =>
    heardAfter(part.mediaId === null ? [] : [part.mediaId], part.changes)), changes))
}

function heardAfter(heard: Id[], changes: SoundPlan['changes']): Id[] {
  for (const change of changes) {
    if (silences(change)) heard = []
    else if (change.type === 'music') heard = [...heard, change.mediaId]
  }
  return heard
}

/** Ends an attempt, with the reason. */
class Stop extends Error {
  readonly why: WhyNotSaved
  constructor(why: WhyNotSaved, cause?: unknown) {
    super(why.type, { cause })
    this.why = why
  }
}
/** Ends an attempt that may go better the next time. */
class TryAgain extends Error {
  readonly why: 'graphics' | 'picture-encoder'
  constructor(why: TryAgain['why'], message: string) {
    super(message)
    this.why = why
  }
}

/** `work`, or null if it takes too long. */
async function inTime<T>(work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, MOST_WAIT, null) })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** False if a file was changed, moved or deleted since it was chosen. */
async function isThere(file: Blob): Promise<boolean> {
  try {
    await file.slice(0, 16).arrayBuffer()
    return true
  } catch { return false }
}

/** Chrome on Linux and Firefox can't write AAC. Their encoder is about 1 MB, so it loads only here. */
async function canWriteSound(): Promise<boolean> {
  const wanted = { numberOfChannels: 2, sampleRate: SAMPLE_RATE, bitrate: AUDIO_BITRATE }
  try {
    if (await canEncodeAudio('aac', wanted)) return true
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
    registerAacEncoder()
    return await canEncodeAudio('aac', wanted)
  } catch (error) {
    console.warn(error)
    return false
  }
}

/** Says when any of these numbers changed, to whoever waits for that. */
class Position {
  /** Seconds of the clip that are in the file. */
  sound = 0
  pictures = 0
  #waiting: (() => void)[] = []
  moved(): void {
    for (const go of this.#waiting.splice(0)) go()
  }
  async until(there: () => boolean): Promise<void> {
    while (!there()) await new Promise<void>((resolve) => { this.#waiting.push(resolve) })
  }
}

/** What stays the same if it has to start again. */
type Prepared = {
  request: SaveRequest
  plan: RenderPlan
  sound: ClipSound
  /** Anything that goes on, so that it isn't given up. */
  alive(): void
  progress(stage: SaveProgress['stage'], frames: number): void
  /** Rejects when it is to stop. */
  stopped: Promise<never>
}

function startWorker(request: SaveRequest, plan: RenderPlan, more: Pick<PictureJob, 'software' | 'onlyCheck'>,
  listen: (message: FromWorker) => void, broken: (error: Error) => void): Worker {
  const worker = new SaveWorker()
  worker.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => listen(data))
  worker.addEventListener('error', (event) => {
    event.preventDefault()
    broken(new Error(event.message || 'the worker stopped'))
  })
  worker.addEventListener('messageerror', () => broken(new Error('a message was lost')))
  const { project, clipId, files, font, fonts } = request
  const job: PictureJob = { project, clipId, font, fonts: fonts ?? new Map(), recordings: files.recordings, logos: files.logos,
    bitrate: bitrateOf(plan), ...more }
  worker.postMessage({ type: 'start', job } satisfies ToWorker)
  return worker
}

/** Looks at the whole clip, for the dialog before saving. It takes a fraction of a second. */
export async function checkSave(request: SaveRequest): Promise<SaveCheck> {
  let plan: RenderPlan
  try {
    plan = planClip(request.project, request.clipId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { problems: [{ type: 'clip', message }], skipsDenoise: false, duration: 0, frameCount: 0,
      width: 0, height: 0, bytes: 0 }
  }
  const { recordings, music } = request.files
  const { duration, frameCount, width, height } = plan
  const bytes = bytesOf(plan)
  const problems: SaveProblem[] = []
  if (duration > LONGEST + 1e-6) problems.push({ type: 'too-long', duration })
  else if (!request.target && bytes > MOST_IN_MEMORY) problems.push({ type: 'too-big', bytes })

  const { parts } = request.project.clips.find(({ id }) => id === request.clipId)!
  const seen = recordingsIn(plan)
  const heard = heardIn(plan.sound)
  const kinds = new Map(request.project.media.map(({ id, kind }) => [id, kind]))
  await Promise.all([...new Set([...seen, ...heard])].map(async (mediaId) => {
    if (kinds.get(mediaId) === 'music') {
      if (!music.has(mediaId)) problems.push({ type: 'sound', mediaId })
      return
    }
    const file = recordings.get(mediaId)
    const recording = file && await inTime(Recording.open(file).catch(() => null))
    const end = Math.max(0, ...parts.filter((one) => one.mediaId === mediaId).map((one) => one.end))
    if (!recording) problems.push({ type: 'recording', mediaId })
    // Its last picture would stand still. The very last frame may be missing from rounding.
    else if (end > recording.duration + 1.5 / recording.fps)
      problems.push({ type: 'too-short', mediaId, duration: recording.duration, end })
    else if (heard.has(mediaId) && recording.hasAudio && !recording.canPlaySound)
      problems.push({ type: 'sound', mediaId })
    recording?.close()
  }))
  if (plan.sound.hasSound && !await canWriteSound()) problems.push({ type: 'sound-encoder' })

  for (let tries = 0; ; tries++) {
    const found = await new Promise<FromWorker>((resolve, reject) => {
      const worker = startWorker(request, plan, { software: false, onlyCheck: true }, (message) => {
        worker.terminate()
        resolve(message)
      }, (error) => { worker.terminate(); reject(error) })
    })
    if (found.type === 'failed') {
      if (found.what === 'lost' && tries < MOST_RESTARTS) continue
      throw new Error(found.message)
    }
    if (found.type !== 'problems') continue
    problems.push(...found.problems)
    if (!found.canEncode) problems.push({ type: 'picture-encoder' })
    break
  }
  const { skipsDenoise } = prepareSound(plan, () => Promise.reject(new Error('nothing is read here')))
  return { problems, skipsDenoise, duration, frameCount, width, height, bytes }
}

/**
 * Saves a clip. It never throws: the result says how it ended. If that isn't well, the target is
 * as empty as it was.
 */
export async function saveClip(request: SaveRequest, options: SaveOptions = {}): Promise<SaveResult> {
  try {
    if (request.target && !await isOurs(request.target)) throw new Stop({ type: 'not-ours' })
    const save = () => saved(request, options)
    // A tab that holds a lock isn't put to sleep in the background.
    return await (navigator.locks?.request(`clipscript-save-${crypto.randomUUID()}`, save) ?? save())
  } catch (error) {
    const why: WhyNotSaved = error instanceof Stop ? error.why : { type: 'unknown' }
    if (why.type !== 'cancelled' && why.type !== 'problems') console.warn(error)
    return { saved: false, why, message: inWords(why, request.project) }
  }
}

/**
 * Whether a file is in the browser's own storage, with nothing in it. A file that a person picked
 * must never get here: opening it, or making room for it, could destroy what they have.
 */
async function isOurs(target: FileSystemFileHandle): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory()
    return await root.resolve(target) !== null && (await target.getFile()).size === 0
  } catch (error) {
    console.warn(error)
    return false
  }
}

async function saved(request: SaveRequest, options: SaveOptions): Promise<SaveResult> {
  const { onProgress, signal, patience = PATIENCE } = options
  const { files } = request
  let stop!: (error: Stop) => void
  const stopped = new Promise<never>((_resolve, reject) => { stop = reject })
  stopped.catch(() => {})
  const cancel = () => stop(new Stop({ type: 'cancelled' }))
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel)

  // Counts its own turns, so that a computer that slept isn't taken for one that is stuck.
  let quiet = 0
  /** The recordings and songs whose sound is being read. */
  const reading = new Set<Id>()
  const watch = setInterval(() => {
    if (++quiet > WATCH_TURNS) void whatIsStuck(request, reading).then((why) => stop(new Stop(why)))
  }, patience / WATCH_TURNS)

  const report = reporter(onProgress)
  const recordings = new Map<Id, Recording>()
  try {
    report('preparing', 0, 0)
    const check = await Promise.race([checkSave(request), stopped])
    if (check.problems.length) throw new Stop({ type: 'problems', problems: check.problems })

    const plan = planClip(request.project, request.clipId)
    for (const mediaId of heardIn(plan.sound)) {
      const file = files.recordings.get(mediaId)
      if (file) recordings.set(mediaId, await openAgain(mediaId, file))
    }
    const read = async (mediaId: Id, start: number, end: number): Promise<Stereo> => {
      const recording = recordings.get(mediaId)
      reading.add(mediaId)
      try {
        if (recording) return stereoOf(await recording.sound(start, end))
        return await files.music.get(mediaId)!(start, end)
      } catch (error) {
        throw await blame(request, mediaId, error)
      } finally {
        reading.delete(mediaId)
      }
    }
    const prepared: Prepared = {
      request, plan, stopped, sound: prepareSound(plan, read), alive: () => { quiet = 0 },
      progress: (stage, frames) => {
        quiet = 0
        // From here on it is as good as done, but a slow disk may need a while.
        if (stage === 'finishing') {
          quiet = -10 * WATCH_TURNS
          signal?.removeEventListener('abort', cancel)
        }
        report(stage, frames, plan.frameCount)
      },
    }
    let software = false
    for (let restarts = 0; ; restarts++) {
      try {
        return await attempt(prepared, software)
      } catch (error) {
        if (!(error instanceof TryAgain)) throw error
        console.warn(error)
        const tried = error.why === 'picture-encoder' ? software : restarts >= MOST_RESTARTS
        if (tried) throw new Stop({ type: error.why }, error)
        software ||= error.why === 'picture-encoder'
        report('preparing', 0, plan.frameCount)
        // The graphics need a moment to come back.
        await Promise.race([stopped, new Promise((resolve) => { setTimeout(resolve, 500 * (restarts + 1)) })])
      }
    }
  } finally {
    clearInterval(watch)
    signal?.removeEventListener('abort', cancel)
    for (const recording of recordings.values()) recording.close()
  }
}

/** Names the file that doesn't answer, if that is why nothing happens any more. */
async function whatIsStuck({ files }: SaveRequest, reading: ReadonlySet<Id>): Promise<WhyNotSaved> {
  const answers = await Promise.all(Array.from(files.recordings, async ([mediaId, file]) =>
    ({ mediaId, there: await inTime(isThere(file)) })))
  const silent = answers.find(({ there }) => there === null)
  const mediaId = silent?.mediaId ?? [...reading].find((id) => files.music.has(id))
  return mediaId === undefined ? { type: 'stuck' } : { type: 'file-silent', mediaId }
}

async function openAgain(mediaId: Id, file: Blob): Promise<Recording> {
  try {
    return await Recording.open(file)
  } catch (error) {
    throw new Stop({ type: await isThere(file) ? 'file-damaged' : 'file-changed', mediaId }, error)
  }
}

/** What to say about an error while reading this file. */
async function blame({ files }: SaveRequest, mediaId: Id, error: unknown): Promise<Stop> {
  const file = files.recordings.get(mediaId)
  const type = file && !await isThere(file) ? 'file-changed' : 'file-damaged'
  return new Stop({ type, mediaId }, error)
}

/** Makes the file from its first frame to its last. Throws Stop or TryAgain if it can't. */
async function attempt(prepared: Prepared, software: boolean): Promise<SaveResult> {
  const { request, plan, sound, progress, alive, stopped } = prepared
  const fps = plan.fps[0] / plan.fps[1]
  const { target } = request
  const writable = target && await target.createWritable()
    .catch((error: unknown) => { throw cantWrite(error) })
  const buffer = new BufferTarget()
  let over = false
  let writing: Stop | null = null
  /** Where the file ends, by what was written. */
  let length = 0
  /** Passes on what is written. The real file is closed only when everything was checked. */
  const passing = writable && new WritableStream<StreamTargetChunk>({
    async write({ data, position }) {
      if (over) return
      try {
        await writable.write({ type: 'write', data, position })
        length = Math.max(length, position + data.byteLength)
        alive()
      } catch (error) {
        writing = cantWrite(error)
        throw writing
      }
    },
  })
  const output = new Output({
    // Room for what players need first is kept at the beginning, so that nothing has to be moved.
    format: new Mp4OutputFormat({ fastStart: 'reserve' }),
    target: passing ? new StreamTarget(passing, { chunked: true, chunkSize: WRITE_SIZE }) : buffer,
  })
  const pictures = new EncodedVideoPacketSource('avc')
  output.addVideoTrack(pictures, { frameRate: fps, maximumPacketCount: plan.frameCount })
  const voice = plan.sound.hasSound ? new AudioSampleSource({ codec: 'aac', bitrate: AUDIO_BITRATE }) : null
  const soundLength = Math.round(sound.duration * SAMPLE_RATE)
  if (voice) output.addAudioTrack(voice, { maximumPacketCount: Math.ceil(soundLength / 1024 * 1.1) + 100 })

  const at = new Position()
  let worker: Worker | null = null
  let failed!: (error: unknown) => void
  const failing = new Promise<never>((_resolve, reject) => { failed = reject })
  failing.catch(() => {})

  /** Everything that comes from the worker, one after another. */
  async function addPictures(): Promise<void> {
    let count = 0
    let queue = Promise.resolve()
    const room = Math.max(2, Math.round(PICTURES_AHEAD * fps / 4))
    await new Promise<void>((resolve) => {
      const handle = async (message: FromWorker) => {
        if (over) return
        switch (message.type) {
          case 'problems':
            // They were looked for before, but a file can go in the meantime.
            if (message.problems.length) throw new Stop({ type: 'problems', problems: message.problems })
            if (!message.canEncode) throw new TryAgain('picture-encoder', 'no encoder for this size')
            progress('saving', 0)
            break
          case 'checked':
            alive()
            break
          case 'picture': {
            const { n, data, key, meta } = message
            if (n !== count) throw new Error(`frame ${n} came instead of ${count}`)
            const packet = new EncodedPacket(new Uint8Array(data), key ? 'key' : 'delta', n / fps, 1 / fps)
            await pictures.add(packet, meta ?? undefined)
            count++
            at.pictures = count / fps
            at.moved()
            progress('saving', count)
            // The worker goes on when the sound has caught up.
            if (voice) await at.until(() => over || at.sound >= Math.min(at.pictures - PICTURES_AHEAD, sound.duration))
            worker!.postMessage({ type: 'room', until: count + room } satisfies ToWorker)
            break
          }
          case 'done':
            if (count !== plan.frameCount) throw new Error(`${count} of ${plan.frameCount} frames came`)
            pictures.close()
            resolve()
            break
          case 'failed':
            if (message.what === 'lost') throw new TryAgain('graphics', message.message)
            if (message.what === 'encoder') throw new TryAgain('picture-encoder', message.message)
            if (message.what === 'recording') throw await blame(request, message.mediaId, message.message)
            throw new Error(message.message)
        }
      }
      worker = startWorker(request, plan, { software, onlyCheck: false }, (message) => {
        queue = queue.then(() => handle(message)).catch(failed)
      }, failed)
      worker.postMessage({ type: 'room', until: room } satisfies ToWorker)
    })
  }

  async function addSound(): Promise<void> {
    if (!voice) return
    for (let from = 0; from < soundLength;) {
      await at.until(() => over || from / SAMPLE_RATE <= at.pictures + SOUND_AHEAD)
      if (over) return
      const to = Math.min(soundLength, from + SOUND_PIECE * SAMPLE_RATE)
      const { left, right } = await sound.read(from / SAMPLE_RATE, to / SAMPLE_RATE)
      if (left.length !== to - from) throw new Error(`${left.length} samples came instead of ${to - from}`)
      const data = new Float32Array(2 * left.length)
      data.set(left)
      data.set(right, left.length)
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2,
        sampleRate: SAMPLE_RATE, timestamp: from / SAMPLE_RATE })
      try {
        await voice.add(sample).catch((error: unknown) => {
          throw writing ?? new Stop({ type: 'sound-encoder' }, error)
        })
      } finally {
        sample.close()
      }
      from = to
      at.sound = from / SAMPLE_RATE
      at.moved()
      alive()
    }
    voice.close()
  }

  try {
    const work = async () => {
      await output.start()
      await Promise.all([addPictures(), addSound()])
      progress('finishing', plan.frameCount)
      await output.finalize()
      if (writing) throw writing
    }
    await Promise.race([work(), failing, stopped])
    over = true
    if (!writable) {
      const video = new Blob([buffer.buffer!], { type: 'video/mp4' })
      return { saved: true, video, bytes: video.size }
    }
    // Until then the target is empty.
    await Promise.race([stopped, writable.close().catch((error: unknown) => { throw cantWrite(error) })])
    const video = await target.getFile()
    if (!length || video.size !== length)
      throw new Stop({ type: 'cant-write' }, `${video.size} of ${length} bytes are there`)
    return { saved: true, video, bytes: video.size }
  } catch (error) {
    over = true
    throw writing ?? error
  } finally {
    over = true
    at.moved()
    ;(worker as Worker | null)?.terminate()
    if (output.state !== 'finalized') void output.cancel().catch(() => {})
    // Does nothing if it was closed.
    await writable?.abort().catch(() => {})
  }
}

function cantWrite(error: unknown): Stop {
  const full = error instanceof Error && error.name === 'QuotaExceededError'
  return new Stop({ type: full ? 'disk-full' : 'cant-write' }, error)
}

/** Tells about progress a few times a second, and works out the time left. */
function reporter(tell: SaveOptions['onProgress']) {
  let last: { stage: string; at: number } | null = null
  let marks: { at: number; frames: number }[] = []
  return (stage: SaveProgress['stage'], frames: number, frameCount: number) => {
    if (!tell) return
    const now = performance.now()
    if (last?.stage === stage && now - last.at < REPORT_EVERY) return
    if (last?.stage !== stage) marks = []
    last = { stage, at: now }
    marks.push({ at: now, frames })
    while (marks.length > 2 && now - marks[0]!.at > JUDGED_OVER) marks.shift()
    const [first] = marks
    const known = stage === 'saving' && now - first!.at >= LEAST_JUDGED && frames > first!.frames
    const secondsLeft = known
      ? (frameCount - frames) * (now - first!.at) / (frames - first!.frames) / 1000 : null
    tell({ stage, frames, frameCount, secondsLeft })
  }
}

// In plain words

const clock = (seconds: number) =>
  `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

function nameOf(mediaId: Id, { media }: Project): string {
  return media.find(({ id }) => id === mediaId)?.name ?? 'A file'
}

/** One problem in a sentence or two, with what to do about it. */
export function problemInWords(problem: SaveProblem, project: Project): string {
  switch (problem.type) {
    case 'clip': return `This clip can't be saved: ${problem.message}.`
    case 'recording': return `${nameOf(problem.mediaId, project)} can't be read. Choose it again.`
    case 'sound': {
      const name = nameOf(problem.mediaId, project)
      return project.media.find(({ id }) => id === problem.mediaId)?.kind === 'music'
        ? `${name} is missing. Choose it again, or remove it.`
        : `This browser can't play the sound of ${name}. Mute it, or export the zip and run its script.`
    }
    case 'logo': return `${nameOf(problem.mediaId, project)} is missing. Choose it again, or remove it.`
    case 'font': return "The font for texts didn't load. Reload the page and try again."
    case 'caption': return `A text can't be drawn: ${problem.message}.`
    case 'too-short':
      return `${nameOf(problem.mediaId, project)} is only ${clock(problem.duration)} long, but a cut goes on to `
        + `${clock(problem.end)}. Choose the whole file again, or shorten the cut.`
    case 'too-long':
      return `This clip is ${clock(problem.duration)} long. Videos saved here can be up to `
        + `${LONGEST / 60} minutes. Shorten it, or export the zip and run its script.`
    case 'too-big':
      return `This video would be about ${Math.round(problem.bytes / 1e6)} MB. This browser can save up to `
        + `${MOST_IN_MEMORY / 1e6} MB. Use Chrome or Edge, shorten it, or export the zip and run its script.`
    case 'picture-encoder':
      return "This browser can't save videos of this size. Use Chrome or Edge, or export the zip and run its script."
    case 'sound-encoder':
      return "The part that saves sound didn't load. Go online, reload the page and try again."
  }
}

function inWords(why: WhyNotSaved, project: Project): string {
  switch (why.type) {
    case 'cancelled': return 'Stopped. No video was saved.'
    case 'problems': return why.problems.map((problem) => problemInWords(problem, project)).join(' ')
    case 'file-changed':
      return `${nameOf(why.mediaId, project)} was moved, changed or deleted. Choose it again.`
    case 'file-damaged': return `Part of ${nameOf(why.mediaId, project)} can't be read. It may be damaged.`
    case 'file-silent':
      return `${nameOf(why.mediaId, project)} doesn't answer. Check the disk that it is on, and try again.`
    case 'disk-full': return "There isn't enough room to make the video. Free some disk space, and try again."
    case 'cant-write': return "The browser couldn't write the video. Reload the page and try again."
    case 'not-ours': return 'The video would have replaced another file, so it was not saved. Reload the page and try again.'
    case 'graphics': return "The browser's graphics stopped several times. Restart the browser and try again."
    case 'picture-encoder': return "The browser's video encoder stopped. Restart the browser and try again."
    case 'sound-encoder': return "The sound couldn't be written. Reload the page and try again."
    case 'stuck': return 'Nothing happened for a minute, so it was stopped. Reload the page and try again.'
    case 'unknown': return 'Something went wrong in the browser. Reload the page and try again.'
  }
}

