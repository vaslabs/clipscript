import { writeMp4 } from './media/export.ts'
import { CantOpen, Recording } from './media/source.ts'

/** Only for tests: a bare page that proves this browser can read, play and write video. */
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const chooser = find<HTMLInputElement>('file')
const status = find('status')
const video = find<HTMLVideoElement>('video')
const canvas = find<HTMLCanvasElement>('canvas')
const frameNumber = find<HTMLInputElement>('frame')
const readButton = find<HTMLButtonElement>('read')
const writeButton = find<HTMLButtonElement>('write')
const link = find<HTMLAnchorElement>('written')

let recording: Recording | undefined

function allow(allowed: boolean) {
  readButton.disabled = writeButton.disabled = !allowed
}

/** Runs one action at a time and shows how it ended. */
async function show(busy: string, failed: string, action: () => Promise<string>) {
  chooser.disabled = true
  allow(false)
  status.textContent = busy
  try {
    status.textContent = await action()
  } catch (error) {
    console.warn(error)
    status.textContent = failed
  }
  chooser.disabled = false
  allow(recording !== undefined)
}

chooser.addEventListener('change', () => {
  const file = chooser.files?.[0]
  if (!file) return
  void show('Opening…', "This browser can't play this file.", async () => {
    recording?.close()
    recording = undefined
    URL.revokeObjectURL(video.src)
    video.src = URL.createObjectURL(file)
    try {
      recording = await Recording.open(file)
    } catch (error) {
      if (error instanceof CantOpen) return `Can't open this file: ${error.reason}`
      throw error
    }
    const { width, height, fps, duration, hasAudio, canPlaySound } = recording
    video.dataset['offset'] = String(recording.playerOffset)
    const facts = [
      `${width} × ${height}`,
      `${Number(fps.toFixed(3))} frames a second`,
      `${Number(duration.toFixed(3))} s`,
      !hasAudio ? 'no sound' : canPlaySound ? 'with sound' : "with sound this browser can't play",
    ]
    return `Ready: ${facts.join(', ')}`
  })
})

readButton.addEventListener('click', () => {
  void show('Reading…', "The frame couldn't be read.", async () => {
    const number = frameNumber.valueAsNumber
    using frame = await recording!.frame(number)
    if (!frame) throw new Error(`frame ${number} is missing`)
    canvas.width = frame.displayWidth
    canvas.height = frame.displayHeight
    frame.draw(canvas.getContext('2d')!, 0, 0)
    return `Frame ${number}`
  })
})

writeButton.addEventListener('click', () => {
  void show('Writing…', "The test video couldn't be written.", async () => {
    const shape = { firstFrame: frameNumber.valueAsNumber, width: 1080, height: 1920 }
    const file = await writeMp4(recording!, { ...shape, frameCount: Math.round(3 * recording!.fps) })
    URL.revokeObjectURL(link.href)
    link.href = URL.createObjectURL(file)
    link.hidden = false
    return 'Written'
  })
})
