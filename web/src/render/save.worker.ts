/* oxlint-disable unicorn/require-post-message-target-origin -- that is for windows, not workers */
/**
 * Draws and encodes the pictures of a saved video, away from the page, so that the page stays
 * usable and a tab in the background goes on at full speed. save.ts has the other half.
 */
import { Recording } from '../media/source.ts'
import type { Font } from '../model/fonts.ts'
import type { Id, Project } from '../model/project.ts'
import { sizeOfI420, toI420, VIDEO_COLORS } from './colors.ts'
import { DrawingLost, Painter, pictureOf, type Problem } from './draw.ts'
import { loadCaptionFont } from './effects.ts'
import { endOfPart } from './pictures.ts'
import { planClip, type RenderPlan } from './plan.ts'

export type FontFiles = ReadonlyMap<Font, { bytes: ArrayBuffer; name: string }>

export type PictureJob = {
  project: Project
  clipId: Id
  font: ArrayBuffer
  fonts: FontFiles
  recordings: ReadonlyMap<Id, Blob>
  logos: ReadonlyMap<Id, Blob>
  bitrate: number
  /** Not on the graphics card, which may be what failed before. */
  software: boolean
  /** Only look for problems. */
  onlyCheck: boolean
}
/** To the worker: first the job, and then up to which frame there is room for more. */
export type ToWorker = { type: 'start'; job: PictureJob } | { type: 'room'; until: number }
export type FromWorker =
  /** Empty if it is ready. Otherwise nothing else comes. */
  | { type: 'problems'; problems: Problem[]; canEncode: boolean }
  | { type: 'picture'; n: number; data: ArrayBuffer; key: boolean; meta: EncodedVideoChunkMetadata | null }
  /** The next cut can be read from its beginning to its end. Only says that it goes on. */
  | { type: 'checked' }
  /** All frames were drawn, encoded and checked. */
  | { type: 'done' }
  /** `lost`: the graphics process stopped, and everything has to be drawn again. */
  | { type: 'failed'; what: 'lost' | 'encoder' | 'other'; message: string }
  | { type: 'failed'; what: 'recording'; mediaId: Id; message: string }

/** Frames given to the encoder at once. */
const MOST_WAITING = 6
/** Seconds from one complete picture to the next, where players can jump to. */
const KEY_EVERY = 2
/** Losing the graphics process breaks other things too, and is only known a little later. */
const UNTIL_KNOWN = 400

const page = globalThis as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<ToWorker>) => void): void
}

/** Frames before this one may be sent. The page raises it as it gets them into the file. */
const room = { until: 0, more: () => {} }
async function roomFor(n: number): Promise<void> {
  while (n >= room.until) await new Promise<void>((resolve) => { room.more = resolve })
}

page.addEventListener('message', ({ data }) => {
  if (data.type === 'start') void save(data.job)
  else {
    room.until = data.until
    room.more()
  }
})

/** H.264 levels: the size of a frame and of a second in blocks of 16x16 pixels. */
const LEVELS = [
  [0x1f, 3600, 108_000], [0x28, 8192, 245_760], [0x2a, 8704, 522_240], [0x32, 22_080, 589_824],
  [0x33, 36_864, 983_040], [0x34, 36_864, 2_073_600], [0x3c, 139_264, 4_177_920],
  [0x3e, 139_264, 16_711_680],
] as const

async function encoderFor({ width, height, fps }: RenderPlan, { bitrate, software }: PictureJob):
Promise<VideoEncoderConfig | null> {
  if (!('VideoEncoder' in globalThis)) return null
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16)
  const rate = fps[0] / fps[1]
  const level = LEVELS.find(([, frame, second]) => blocks <= frame && blocks * rate <= second)
  if (!level) return null
  const number = level[0].toString(16)
  // High, main and simple: the first makes the best pictures, and all of them play everywhere.
  for (const profile of ['6400', '4d00', '42e0']) {
    const config: VideoEncoderConfig = {
      codec: `avc1.${profile}${number}`, width, height, framerate: rate, bitrate,
      avc: { format: 'avc' }, latencyMode: 'quality',
      hardwareAcceleration: software ? 'prefer-software' : 'no-preference',
    }
    const answer = await VideoEncoder.isConfigSupported(config).catch(() => null)
    if (answer?.supported) return config
  }
  return null
}

/** Trouble with one of the recordings. */
class BadRecording extends Error {
  readonly mediaId: Id
  constructor(mediaId: Id, cause: unknown) {
    super(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause), { cause })
    this.mediaId = mediaId
  }
}
class BadEncoder extends Error {}

/** `work`, with its errors blamed on this recording. */
async function reading<T>(mediaId: Id, work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    throw new BadRecording(mediaId, error)
  }
}

async function save(job: PictureJob): Promise<void> {
  // An odd size can't be stored, so its last row or column is left out.
  const plan = planClip(job.project, job.clipId)
  const [width, height] = [plan.width & ~1, plan.height & ~1]
  const canvas = new OffscreenCanvas(plan.width, plan.height)
  // Asked in this way, Chrome goes on drawing on the graphics card though every frame is read.
  const context = canvas.getContext('2d', { willReadFrequently: false })
  let lost = false
  canvas.addEventListener('contextlost', () => { lost = true })
  let painter: Painter | null = null
  const images = new Map<Id, ImageBitmap>()
  const tidy = () => {
    painter?.close()
    for (const image of images.values()) image.close()
  }
  try {
    if (!context) throw new Error("this browser can't draw the video")
    await Promise.all(Array.from(job.logos, async ([id, file]) => {
      const image = await createImageBitmap(file).catch(() => null)
      if (image) images.set(id, image)
    }))
    // Without the font, `problems` says so.
    const font = await loadCaptionFont(job.font).catch(() => '')
    await Promise.all(Array.from(job.fonts, ([one, { bytes, name }]) => loadCaptionFont(bytes, one, name).catch(() => '')))
    painter = new Painter(plan, { font, images })
    const problems = painter.problems()
    const config = await encoderFor({ ...plan, width, height }, job)
    page.postMessage({ type: 'problems', problems, canEncode: config !== null })
    if (problems.length || !config || job.onlyCheck) return
    await draw(plan, job, painter, context, config)
    tidy()
    page.postMessage({ type: 'done' })
  } catch (error) {
    tidy()
    if (!(error instanceof DrawingLost)) await new Promise((resolve) => { setTimeout(resolve, UNTIL_KNOWN) })
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    if (error instanceof DrawingLost || lost || context?.isContextLost()) page.postMessage({ type: 'failed', what: 'lost', message })
    else if (error instanceof BadRecording)
      page.postMessage({ type: 'failed', what: 'recording', mediaId: error.mediaId, message })
    else page.postMessage({ type: 'failed', what: error instanceof BadEncoder ? 'encoder' : 'other', message })
  }
}

/** The frames of a recording that some finished frames show, in order, each only once in a row. */
function* sourceFrames(plan: RenderPlan, from: number, to: number): Generator<number> {
  let last = -1
  for (let n = from; n < to; n++) {
    const { sourceFrame } = plan.frameAt(n)
    if (sourceFrame !== last) yield sourceFrame
    last = sourceFrame
  }
}

async function draw(plan: RenderPlan, job: PictureJob, painter: Painter,
  context: OffscreenCanvasRenderingContext2D, config: VideoEncoderConfig): Promise<void> {
  const { width, height } = config
  const [rate, per] = plan.fps
  const timeOf = (n: number) => Math.round(n * 1e6 * per / rate)
  const keyEvery = Math.max(1, Math.round(KEY_EVERY * rate / per))

  let encoded = 0
  let broken: unknown = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new ArrayBuffer(chunk.byteLength)
      chunk.copyTo(data)
      // Every frame has to come out, and in order. An encoder could leave some out to save space.
      if (chunk.timestamp !== timeOf(encoded))
        broken ??= new Error(`frame ${encoded} was left out by the encoder`)
      page.postMessage({
        type: 'picture', n: encoded++, data, key: chunk.type === 'key', meta: meta?.decoderConfig ? meta : null,
      }, [data])
    },
    error: (error) => { broken ??= error },
  })
  const checkEncoder = () => {
    if (broken !== null) throw new BadEncoder(String(broken))
    if (encoder.state === 'closed') throw new BadEncoder('it stopped')
  }

  const open = new Map<Id, Recording>()
  const stop = new AbortController()
  const colors = new Uint8Array(sizeOfI420(width, height))
  try {
    // All of them first, because it would be a pity to find out at the end.
    for (let n = 0; n < plan.frameCount; n = endOfPart(plan, n)) {
      const { mediaId, sourceFrame } = plan.frameAt(n)
      let recording = open.get(mediaId)
      if (!recording) {
        const file = job.recordings.get(mediaId)
        if (!file) throw new BadRecording(mediaId, 'it is missing')
        recording = await reading(mediaId, Recording.open(file))
        open.set(mediaId, recording)
      }
      const last = plan.frameAt(endOfPart(plan, n) - 1).sourceFrame
      if (!await reading(mediaId, recording.isWhole(sourceFrame, last)))
        throw new BadRecording(mediaId, 'a part that is needed is damaged')
      page.postMessage({ type: 'checked' })
    }
    encoder.configure(config)
    for (let n = 0; n < plan.frameCount;) {
      const end = endOfPart(plan, n)
      const { mediaId } = plan.frameAt(n)
      const recording = open.get(mediaId)!
      const samples = recording.heldFrames(sourceFrames(plan, n, end), stop.signal)
      try {
        while (n < end) {
          const { value: sample } = await reading(mediaId, samples.next())
          if (!sample) throw new BadRecording(mediaId, `there is no picture for frame ${n}`)
          const picture = await pictureOf(sample)
          try {
            const { sourceFrame } = plan.frameAt(n)
            for (; n < end && plan.frameAt(n).sourceFrame === sourceFrame; n++) {
              await roomFor(n)
              painter.draw(context, n, picture)
              const { data } = context.getImageData(0, 0, width, height)
              painter.check(context)
              toI420(data, width, height, colors)
              checkEncoder()
              const frame = new VideoFrame(colors, {
                format: 'I420', codedWidth: width, codedHeight: height, timestamp: timeOf(n),
                duration: timeOf(n + 1) - timeOf(n), colorSpace: VIDEO_COLORS,
              })
              try {
                encoder.encode(frame, { keyFrame: n % keyEvery === 0 })
              } catch (error) {
                throw new BadEncoder(String(error))
              } finally {
                frame.close()
              }
              while (encoder.encodeQueueSize > MOST_WAITING) {
                checkEncoder()
                await new Promise<void>((resolve) => {
                  encoder.addEventListener('dequeue', () => resolve(), { once: true })
                  // It says nothing more once it has stopped.
                  setTimeout(resolve, 200)
                })
              }
            }
          } finally {
            picture.close()
          }
        }
      } finally {
        // It keeps the last picture until then, also after an error out here.
        await samples.return()
      }
    }
    await encoder.flush().catch((error: unknown) => { throw new BadEncoder(String(error)) })
    checkEncoder()
    if (encoded !== plan.frameCount) throw new BadEncoder(`${encoded} of ${plan.frameCount} frames came out`)
    painter.check(context)
  } finally {
    stop.abort()
    if (encoder.state !== 'closed') encoder.close()
    for (const recording of open.values()) recording.close()
  }
}
