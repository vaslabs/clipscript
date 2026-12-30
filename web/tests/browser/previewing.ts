/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** What the tests of the preview share: recordings to play, and tools in the page to watch it. */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Media, Project } from '../../src/model/project.ts'
import type { Preview, PreviewState } from '../../src/render/preview.ts'
import { GRID, makeRecording, run } from '../media.ts'
import { badge, match, track } from '../unit/samples.ts'
import { FONT, openStudio, type Studio } from './rendering.ts'

/** Every two seconds the picture is white for a tenth of a second, with a tone. */
export const FLASH = { every: 2, first: 1, length: 0.1 }

export const media: Media[] = [
  { ...match, id: 'numbers', name: 'numbers.mp4', duration: 12 },
  { ...match, id: 'flash', name: 'flash.mp4', duration: 30 },
  { ...match, id: 'other', name: 'other.mp4', duration: 30, width: 1280, height: 720, fps: [30, 1] },
  { ...track, id: 'music', name: 'music.wav', duration: 400 },
  { ...badge, id: 'logo', name: 'logo.png' },
]

export function makeFiles(folder: string): Record<string, string> {
  const files: Record<string, string> = { font: FONT }
  for (const { name } of media) files[name] = join(folder, name)
  makeRecording(files['numbers.mp4']!, 12)
  const lit = `lt(mod(t+${FLASH.every - FLASH.first},${FLASH.every}),${FLASH.length})`
  for (const [name, size, rate] of [['flash.mp4', '1920x1080', 60], ['other.mp4', '1280x720', 30]])
    run('ffmpeg', ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=${rate}:d=30`,
      '-f', 'lavfi', '-i', `aevalsrc='0.8*sin(2*PI*1000*t)*${lit}':s=48000:d=30`,
      '-vf', `eq=brightness=-0.2:contrast=0.3,drawbox=t=fill:color=white:enable='lt(mod(n+${FLASH.first * Number(rate)},${FLASH.every * Number(rate)}),${FLASH.length * Number(rate)})',format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-g', '250', '-c:a', 'aac', '-b:a', '192k', files[String(name)]!])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:r=44100:d=400', '-af', 'volume=0.5',
    files['music.wav']!])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=1', '-frames:v', '1',
    files['logo.png']!])
  return files
}

/** In the page, as globals. */
export type Tools = {
  studio: Studio
  preview: Preview
  canvas: HTMLCanvasElement
  audio: AudioContext
  files: {
    recordings: Map<string, Awaited<ReturnType<Studio['Recording']['open']>>>
    logos: Map<string, Blob>
    music: Map<string, Awaited<ReturnType<Studio['openMusic']>>>
  }
  states: PreviewState[]
  /** The number in a picture made by `makeRecording`, or null. */
  number(): number | null
  /** Brightness in the middle, from 0 to 255. */
  light(): number
  /** Waits until it is true, and says how many milliseconds that took. */
  until(done: () => boolean, most?: number): Promise<number>
  /**
   * What was heard: the peak of each block of 128 samples, and when its first one was played: by
   * the clock of the context, and when it leaves the speakers, by that of the page.
   */
  heard: { at: number; peak: number; out: number }[]
  /** Pictures and decoded frames that were made and not closed. */
  open: { pictures: number; frames: number }
}

/** Opens a page with a preview of this size, which shows this project's clip `c`. */
export async function openPreview(page: Page, paths: Record<string, string>, project: Project,
  size = { width: 640, height: 360 }): Promise<void> {
  await openStudio(page, paths)
  await page.evaluate(async ({ given, box, grid }) => {
    const { studio } = globalThis as unknown as Tools
    const get = async (name: string) => (await fetch(`./${name}`)).blob()

    const made = globalThis.createImageBitmap.bind(globalThis) as (from: ImageBitmapSource) => Promise<ImageBitmap>
    const open = { pictures: 0, frames: 0 }
    globalThis.createImageBitmap = (async (from: ImageBitmapSource) => {
      const picture = await made(from)
      open.pictures++
      const close = picture.close.bind(picture)
      let closed = false
      picture.close = () => { if (!closed) open.pictures--; closed = true; close() }
      return picture
    }) as typeof createImageBitmap

    const files: Tools['files'] = { recordings: new Map(), logos: new Map(), music: new Map() }
    for (const { id, name, kind } of given.media) {
      const file = await get(name)
      if (kind === 'image') files.logos.set(id, file)
      else if (kind === 'music') files.music.set(id, await studio.openMusic(file))
      else files.recordings.set(id, await studio.Recording.open(file))
    }
    for (const recording of files.recordings.values()) {
      const held = recording.heldFrames.bind(recording)
      recording.heldFrames = async function* (numbers, signal) {
        for await (const sample of held(numbers, signal)) {
          open.frames++
          const close = sample.close.bind(sample)
          let closed = false
          sample.close = () => { if (!closed) open.frames--; closed = true; close() }
          yield sample
        }
      }
    }

    const canvas = document.createElement('canvas')
    canvas.style.cssText = `width: ${box.width}px; height: ${box.height}px; object-fit: contain`
    document.body.append(canvas)
    const audio = new AudioContext({ sampleRate: 48_000 })
    // Listens to what the speakers get.
    await audio.audioWorklet.addModule(URL.createObjectURL(new Blob([`
      registerProcessor('ear', class extends AudioWorkletProcessor {
        process([input]) {
          let peak = 0
          for (const side of input) for (const value of side) peak = Math.max(peak, Math.abs(value))
          this.port.postMessage({ at: currentTime, peak })
          return true
        }
      })`], { type: 'text/javascript' })))
    const ear = new AudioWorkletNode(audio, 'ear')
    const heard: Tools['heard'] = []
    ear.port.addEventListener('message', ({ data }) => {
      const { contextTime, performanceTime } = audio.getOutputTimestamp()
      heard.push({ ...data, out: performanceTime! + (data.at - contextTime!) * 1000 })
    })
    ear.port.start()
    ear.connect(audio.destination)

    const look = (width: number, height: number) => {
      const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
      return () => {
        context.drawImage(canvas, 0, 0, width, height)
        return context.getImageData(0, 0, width, height).data
      }
    }
    const [squares, middle] = [look(grid.width * 20, grid.height * 20), look(16, 9)]
    const states: PreviewState[] = []
    const preview = new studio.Preview({
      canvas, audio, output: ear, onChange: (state) => { states.push(state) },
      font: await studio.loadCaptionFont(await (await get('font')).arrayBuffer()),
    })
    Object.assign(globalThis, {
      preview, canvas, audio, files, states, heard, open,
      light: () => middle()[(4 * 16 + 8) * 4 + 1]!,
      number: () => {
        const data = squares()
        const at = (x: number, y: number) => data[((y * 20 + 10) * grid.width * 20 + x * 20 + 10) * 4 + 1]!
        let number = 0
        for (let digit = 0; digit < 12; digit++) {
          const [plain, swapped] = [at(digit + 2, 2), at(digit + 2, 6)]
          if (Math.abs(plain - swapped) < 100) return null
          if (plain > swapped) number += 2 ** digit
        }
        return number
      },
      until: async (done: () => boolean, most = 5000) => {
        const start = performance.now()
        while (!done()) {
          if (performance.now() - start > most) throw new Error(`still not after ${most} ms: ${String(done)}`)
          await new Promise((resolve) => { setTimeout(resolve, 2) })
        }
        return performance.now() - start
      },
    } satisfies Partial<Tools>)
    preview.show(studio.planClip(given, 'c'), files)
  }, { given: project, box: size, grid: GRID })
}
