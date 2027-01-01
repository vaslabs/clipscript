/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** What the tests of saved videos share: a page like the real one, files on disk, and measuring. */
import { execFile } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { type Font, FONTS } from '../../src/model/fonts.ts'
import type { Media, Project } from '../../src/model/project.ts'
import type { SaveProgress, SaveRequest, SaveResult } from '../../src/render/save.ts'
import { POLICY } from '../../csp.ts'
import { run } from '../media.ts'
import { bundled, FONT, FONT_FILES, type Studio } from './rendering.ts'

/** In the page, as globals. */
export type Tools = {
  studio: Studio
  request: SaveRequest
  /** Where the last video was to go, and what else is in that folder. */
  folder: FileSystemDirectoryHandle
  names(): Promise<string[]>
  progress: SaveProgress[]
  save(more?: { signal?: AbortSignal; patience?: number; stopAt?: number }): Promise<SaveResult>
  result: SaveResult | null
}

/**
 * Opens a page with the policy of the real one, and gets everything ready to save clip `c`. The
 * files come from the disk, as for a person. `target` is a new file in the browser's own storage.
 */
export async function openSaving(page: Page, paths: Record<string, string>, project: Project,
  target: string | null = 'clip.mp4', keep: string[] = []): Promise<void> {
  const script = await bundled()
  await page.route('**/saving/*', (route) => route.request().url().endsWith('.js')
    ? route.fulfill({ contentType: 'text/javascript', body: script })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html>'
      + `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><link rel="icon" href="data:,">`
      + '<input type="file" multiple><script src="./code.js"></script>' }))
  await page.goto('./saving/page')
  const used = project.media.flatMap(({ name }) => paths[name] && existsSync(paths[name]) ? [paths[name]] : [])
  await page.locator('input').setInputFiles([...used, FONT, ...Object.values(FONT_FILES)])
  await page.evaluate(async ({ given, font, name, others, more }) => {
    const { studio } = globalThis as unknown as Tools
    const chosen = new Map(Array.from(document.querySelector('input')!.files!, (file) => [file.name, file]))
    const files = { recordings: new Map(), logos: new Map(), music: new Map() }
    for (const media of given.media) {
      const file = chosen.get(media.name)
      if (!file || media.kind === 'font') continue
      if (media.kind === 'image') files.logos.set(media.id, file)
      else if (media.kind === 'music') files.music.set(media.id, await studio.openMusic(file))
      else files.recordings.set(media.id, file)
    }
    const folder = await navigator.storage.getDirectory()
    for (const other of others) {
      const writable = await (await folder.getFileHandle(other, { create: true })).createWritable()
      await writable.write('an older file')
      await writable.close()
    }
    const progress: SaveProgress[] = []
    const fonts = new Map<Font, { bytes: ArrayBuffer; name: string }>()
    for (const [one, file, called] of more) {
      const bytes = await chosen.get(file)!.arrayBuffer()
      // The page checks with it, and the worker draws with it.
      await studio.loadCaptionFont(bytes, one, called)
      fonts.set(one, { bytes, name: called })
    }
    const request: SaveRequest = {
      fonts,
      project: given, clipId: 'c', files, font: await chosen.get(font)!.arrayBuffer(),
      target: name === null ? null : await folder.getFileHandle(name, { create: true }),
    }
    const tools: Partial<Tools> = {
      request, folder, progress, result: null,
      names: async () => {
        const found: string[] = []
        for await (const one of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) found.push(one)
        return found.toSorted()
      },
      save: async ({ stopAt = Infinity, signal, patience } = {}) => {
        const stop = new AbortController()
        const result = await studio.saveClip(request, {
          signal: signal ?? stop.signal, ...(patience && { patience }),
          onProgress: (one) => {
            progress.push(one)
            if (one.frames >= stopAt) stop.abort()
          },
        })
        ;(globalThis as unknown as Tools).result = result
        return result
      },
    }
    Object.assign(globalThis, tools)
  }, { given: project, font: basename(FONT), name: target, others: keep,
    more: [...FONTS.filter((one) => JSON.stringify(project).includes(`"font":"${one}"`)).map((one) => [one, basename(FONT_FILES[one]), ''] as const),
      ...project.media.filter((one) => one.kind === 'font').map((one) => [one.id, one.name, one.name] as const)] })
}

type Counted = { openNow: Set<unknown>; workersLeft: string[]; wrong?: string }

/**
 * Counts the pictures and pieces of sound that are open, in the page and in its workers. Waiting for
 * the garbage collector to complain about them would only work now and then. `code` runs in each
 * worker before its own; `self.name` there is what `globalThis.wrong` was in the page.
 */
export async function countOpen(page: Page, code = ''): Promise<void> {
  const counting = `{
    const open = globalThis.openNow = new Set()
    const watch = (one) => { open.add(one); return one }
    for (const name of ['VideoFrame', 'AudioData']) {
      const Real = globalThis[name]
      const { clone, close } = Real.prototype
      Real.prototype.clone = function () { return watch(clone.call(this)) }
      Real.prototype.close = function () { open.delete(this); return close.call(this) }
      globalThis[name] = new Proxy(Real, { construct: (target, all) => watch(new target(...all)) })
    }
    for (const name of ['VideoDecoder', 'AudioDecoder'])
      globalThis[name] = new Proxy(globalThis[name], { construct: (target, [init]) =>
        new target({ ...init, output: (one) => init.output(watch(one)) }) })
    const { close } = ImageBitmap.prototype
    ImageBitmap.prototype.close = function () { open.delete(this); return close.call(this) }
    const make = globalThis.createImageBitmap
    globalThis.createImageBitmap = async (...all) => watch(await make(...all))
  }\n`
  await page.addInitScript(counting)
  await page.addInitScript((added) => {
    const here = globalThis as unknown as Counted
    here.workersLeft = []
    const [RealBlob, RealWorker] = [Blob, Worker]
    globalThis.Blob = class extends RealBlob {
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        super(/javascript/.test(options?.type ?? '') ? [added, ...parts] : parts, options)
      }
      static override [Symbol.hasInstance](one: unknown) { return one instanceof RealBlob }
    }
    globalThis.Worker = class extends RealWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, { ...options, name: here.wrong ?? '' })
        this.addEventListener('message', ({ data }) => {
          if ('left' in data) here.workersLeft.push(`${data.type}: ${data.left}`)
        })
      }
    }
  }, `${counting}{
    const post = globalThis.postMessage.bind(globalThis)
    globalThis.postMessage = (message, ...more) => post(/done|failed/.test(message.type)
      ? { ...message, left: globalThis.openNow.size } : message, ...more)
  }\n{ ${code} }\n`)
}

/** What is still open in the page, and what was in each worker when it said that it had ended. */
export const stillOpen = () => {
  const { openNow, workersLeft } = globalThis as unknown as Counted
  return { page: openNow.size, workers: workersLeft }
}

/** Saves the clip, and brings the video to `path`. */
export async function saveTo(page: Page, path: string): Promise<void> {
  const result = await page.evaluate(() => (globalThis as unknown as Tools).save())
  if (!result.saved) throw new Error(`not saved: ${JSON.stringify(result)}`)
  await fetchVideo(page, path)
}

export async function fetchVideo(page: Page, path: string): Promise<void> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(async () => {
    const { result } = globalThis as unknown as Tools
    if (!result?.saved) throw new Error('there is no video')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(result.video)
    link.download = 'clip.mp4'
    link.click()
  })])
  await download.saveAs(path)
}

export type Facts = {
  video: Record<string, string>
  audio: Record<string, string> | undefined
  length: number
}
export function factsOf(path: string): Facts {
  const { streams, format } = JSON.parse(run('ffprobe', ['-v', 'error', '-count_frames',
    '-show_streams', '-show_format', '-of', 'json', path]).toString())
  return {
    video: streams.find((one: Record<string, string>) => one['codec_type'] === 'video'),
    audio: streams.find((one: Record<string, string>) => one['codec_type'] === 'audio'),
    length: Number(format.duration),
  }
}

/** SSIM of every frame of two videos: of the brightness, and with the colors. */
export function framesAlike(one: string, other: string): { y: number; all: number }[] {
  const out = run('ffmpeg', ['-v', 'error', '-i', one, '-i', other, '-filter_complex',
    '[0:v]settb=1/90000,setpts=N,setsar=1[a];[1:v]settb=1/90000,setpts=N,setsar=1[b];[a][b]ssim=stats_file=-',
    '-f', 'null', '-']).toString()
  return Array.from(out.matchAll(/Y:([\d.]+).*All:([\d.]+)/g), ([, y, all]) => ({ y: Number(y), all: Number(all) }))
}

/** How many samples later `other` is than `one`, looking at a stretch from `from` on. */
export function shiftOf(one: Float32Array, other: Float32Array, from: number, length: number, most = 1500): number {
  let [found, highest] = [0, -Infinity]
  for (let shift = -most; shift <= most; shift++) {
    let sum = 0
    for (let i = from; i < from + length; i++) sum += one[i]! * other[i + shift]!
    if (sum > highest) [found, highest] = [shift, sum]
  }
  return found
}

export const levelOf = (sound: Float32Array, from = 0, to = sound.length) =>
  Math.sqrt(sound.subarray(from, to).reduce((sum, value) => sum + value * value, 0) / (to - from))

/** A tone that rises, so that every moment sounds different. */
const RISING = '0.5*sin(2*PI*(200*t+60*t*t))'

/** Colorful pictures that move, with a rising tone. */
export function makeMoving(path: string, seconds: number, rate: string, size: string,
  pixels = 'yuv420p'): void {
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=${rate}:d=${seconds}`,
    '-f', 'lavfi', '-i', `aevalsrc='${RISING}|0.6*${RISING}':s=48000:d=${seconds}`,
    '-vf', `scale=out_color_matrix=bt709:out_range=tv,format=${pixels}`,
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', path])
}

export function pathsIn(folder: string, media: Media[]): Record<string, string> {
  return Object.fromEntries(media.map(({ name }) => [name, join(folder, name)]))
}

export const spoil = (path: string) => writeFileSync(path, 'something else', { flag: 'a' })

/**
 * Tells what this browser's processes use together at a moment, in MB. Null if the system doesn't
 * answer, as happens with a process that is stuck.
 */
export async function memoryIn(browser: Browser): Promise<() => Promise<number | null>> {
  const session = await browser.newBrowserCDPSession()
  const { processInfo } = await session.send('SystemInfo.getProcessInfo')
  const one = (id: number) => new Promise<number | null>((resolve) => {
    const late = setTimeout(resolve, 2000, null)
    // In a process of its own, because reading this can't be interrupted.
    execFile('cat', [`/proc/${id}/smaps_rollup`], { timeout: 2000 }, (error, text) => {
      clearTimeout(late)
      // It ended.
      resolve(error ? 0 : Number(/^Pss:\s+(\d+)/m.exec(text)?.[1] ?? 0) / 1024)
    })
  })
  return async () => {
    const all = await Promise.all(processInfo.map(({ id }) => one(id)))
    return all.includes(null) ? null : Math.round(all.reduce<number>((sum, more) => sum + more!, 0))
  }
}

/** Takes it again and again. `stop` returns all that were answered. */
export function watching(memory: () => Promise<number | null>, every: number): { stop(): number[] } {
  const found: number[] = []
  let next: ReturnType<typeof setTimeout> | undefined
  let on = true
  const look = async () => {
    const now = await memory()
    if (now !== null) found.push(now)
    if (on) next = setTimeout(() => void look(), every)
  }
  void look()
  return { stop: () => { on = false; clearTimeout(next); return found } }
}
