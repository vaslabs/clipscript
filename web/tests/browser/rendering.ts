import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { build } from 'vite'
import type { Font } from '../../src/model/fonts.ts'
import type { Effect, Media, Part, Project } from '../../src/model/project.ts'
import { generateScript } from '../../src/script/generate.ts'
import { run } from '../media.ts'
import { ROOT, tool } from '../reference/command-line.ts'
import { projectWith } from '../unit/samples.ts'
import { expect } from './fixtures.ts'

export type Studio = typeof import('./render-page.ts')
export type Case = { name: string; parts: Part[]; finish?: Effect[] }

export const cut = (mediaId: string, start: number, end: number, effects: Effect[] = []): Part =>
  ({ id: `${mediaId}${start}`, mediaId, start, end, effects })

let script: Promise<string> | undefined
export function bundled(): Promise<string> {
  script ??= build({
    configFile: false, logLevel: 'error', root: join(ROOT, 'web'),
    build: {
      write: false, target: 'es2023',
      lib: { entry: join(import.meta.dirname, 'render-page.ts'), formats: ['iife'], name: 'studio' },
    },
  }).then((built) => {
    const [output] = Array.isArray(built) ? built : [built]
    if (!output || !('output' in output)) throw new Error('nothing was built')
    return output.output[0].code
  })
  return script
}

/** Opens an empty page with the drawing code in it, which can fetch these files by name. */
export async function openStudio(page: Page, files: Record<string, string>): Promise<void> {
  await page.route('**/rendering/*', (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!)
    if (name === 'page') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,">' })
    return route.fulfill({ body: readFileSync(files[name]!) })
  })
  await page.goto('./rendering/page')
  await page.addScriptTag({ content: await bundled() })
}

export const FONT = join(ROOT, 'assets/fonts/Montserrat-Bold.otf')
export const FONT_FILES: Record<Font, string> = {
  narrow: join(ROOT, 'assets/fonts/FiraSansExtraCondensed-Bold.ttf'), comic: join(ROOT, 'assets/fonts/ComicRelief-Bold.ttf'),
  classic: join(ROOT, 'assets/fonts/Literata-Bold.ttf'), retro: join(ROOT, 'assets/fonts/PressStart2P-Regular.ttf'),
}

export function projectOf({ name, parts, finish = [] }: Case, media: Media[]): Project {
  return projectWith([{ id: 'c', name, parts, finish }], media)
}

/** Makes the video with the real command line. */
export async function makeVideo(folder: string, one: Case, media: Media[]): Promise<string> {
  const path = join(folder, `${one.name}.clj`)
  writeFileSync(path, generateScript(projectOf(one, media), 'c'))
  const video = join(folder, `${one.name}-made.mp4`)
  const { ok, output } = await tool('make-video.sh', [path, video])
  expect(ok, output).toBe(true)
  return video
}

type Alike = {
  /** ffmpeg's SSIM, from 0 to 1, of the brightness, and of brightness and color together. */
  y: number
  all: number
  /** SSIM of the brightness in the least alike square of 120 pixels, which notices small things. */
  worst: number
  /** The largest difference in average brightness of such a square, of 255. SSIM hardly sees it. */
  light: number
  /** How much sharper or busier these rows are here than there: 1 is the same. */
  detail: number
}

export type Rows = [from: number, to: number]

/** Compares pictures with frames of a video as they are stored, in the colors of HD video. */
export function compare(video: string, frames: number[], pictures: string[],
  { width, height }: { width: number; height: number }, rows: Rows = [0, height]): Alike[] {
  return frames.map((frame, i) => {
    const same = `[0:v]select=eq(n\\,${frame}),setpts=0,setsar=1[a];`
      + '[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,setpts=0[b];'
    const seen = run('ffmpeg', ['-v', 'error', '-i', video, '-i', pictures[i]!, '-filter_complex',
      `${same}[a][b]ssim=stats_file=-`, '-frames:v', '1', '-f', 'null', '-']).toString()
    const [, y, all] = /Y:([\d.]+).*All:([\d.]+)/.exec(seen)!
    const both = run('ffmpeg', ['-v', 'error', '-i', video, '-i', pictures[i]!, '-filter_complex',
      `${same}[a][b]vstack,extractplanes=y`, '-frames:v', '1', '-f', 'rawvideo', '-'])
    return { y: Number(y), all: Number(all), ...worstSquare(both, width, height),
      detail: detail(both, width, rows, height) / detail(both, width, rows, 0) }
  })
}

/** The average square of the difference between pixels 3 apart, in rows of one of two pictures. */
function detail(both: Uint8Array, width: number, [from, to]: Rows, skipped: number): number {
  let sum = 0
  for (let y = from + skipped; y < to + skipped; y++)
    for (let x = 3; x < width; x++) sum += (both[y * width + x]! - both[y * width + x - 3]!) ** 2
  return sum / ((to - from) * (width - 3))
}

/** Both pictures are in `both`, one after the other, a byte for each pixel. */
function worstSquare(both: Uint8Array, width: number, height: number): Pick<Alike, 'worst' | 'light'> {
  const [window, square] = [8, 120]
  let [worst, light] = [1, 0]
  for (let top = 0; top + square <= height; top += square) {
    for (let left = 0; left + square <= width; left += square) {
      let sum = 0
      for (let y = top; y < top + square; y += window)
        for (let x = left; x < left + square; x += window) sum += alike(both, width, height, x, y, window)
      worst = Math.min(worst, sum / (square / window) ** 2)
      let more = 0
      for (let y = top; y < top + square; y++)
        for (let x = left; x < left + square; x++) more += both[y * width + x]! - both[(y + height) * width + x]!
      light = Math.max(light, Math.abs(more) / square ** 2)
    }
  }
  return { worst, light }
}

function alike(both: Uint8Array, width: number, height: number, left: number, top: number, size: number): number {
  let [a, b, aa, bb, ab] = [0, 0, 0, 0, 0]
  for (let y = top; y < top + size; y++) {
    for (let x = left; x < left + size; x++) {
      const [one, other] = [both[y * width + x]!, both[(y + height) * width + x]!]
      a += one
      b += other
      aa += one * one
      bb += other * other
      ab += one * other
    }
  }
  const count = size * size
  const [ma, mb] = [a / count, b / count]
  const [c1, c2] = [(0.01 * 255) ** 2, (0.03 * 255) ** 2]
  return (2 * ma * mb + c1) * (2 * (ab / count - ma * mb) + c2)
    / ((ma * ma + mb * mb + c1) * (aa / count - ma * ma + bb / count - mb * mb + c2))
}
