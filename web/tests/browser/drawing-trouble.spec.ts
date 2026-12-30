/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** What the drawing does when something is missing or goes wrong: never a video that lacks a part. */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Effect, Media } from '../../src/model/project.ts'
import { run } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { badge, match, text } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { cut, FONT, openStudio, projectOf, type Studio } from './rendering.ts'

// A graphics process that also works without a graphics card, because only then can it be lost.
test.use({ launchOptions: { args: [
  '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--enable-gpu-rasterization',
] } })

const folder = temporaryFolder()
const path = join(folder.path, 'wide.mp4')
const media: Media[] = [
  { ...match, id: 'wide', name: 'wide.mp4', width: 640, height: 360, duration: 2, fps: [30, 1] },
  { ...badge, id: 'logo', name: 'logo.png' },
]
test.beforeAll(() => {
  folder.make()
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2',
    '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', path])
})
test.afterAll(() => folder.remove())

const words = (id: string, said = 'Skill issue') => text(id, said, { animation: 'none', position: 'center', size: 'big' })
const logo: Effect = { id: 'l', type: 'logo', mediaId: 'logo', size: 0.3, position: 'top-left' }
const project = (effects: Effect[]) => projectOf({ name: 'c', parts: [cut('wide', 0, 1, effects)] }, media)

/** What the tests share in the page. */
type Tools = {
  studio: Studio; font: string; context: OffscreenCanvasRenderingContext2D
  logo(): Promise<ImageBitmap>; picture(): OffscreenCanvas
  /** The name and message of what this throws, or null. */
  thrown(action: () => unknown): Promise<{ name: string; message: string } | null>
}

async function prepare(page: Page, font = true) {
  await openStudio(page, { 'wide.mp4': path, font: FONT })
  await page.evaluate(async (withFont) => {
    const { studio } = globalThis as unknown as Tools
    const filled = (color: string, width: number, height: number) => {
      const context = new OffscreenCanvas(width, height).getContext('2d')!
      context.fillStyle = color
      context.fillRect(0, 0, width, height)
      return context.canvas
    }
    Object.assign(globalThis, {
      font: withFont ? await studio.loadCaptionFont(await (await fetch('./font')).arrayBuffer()) : 'Studio Caption',
      context: new OffscreenCanvas(640, 360).getContext('2d', { alpha: false }),
      logo: () => createImageBitmap(filled('red', 64, 64)), picture: () => filled('blue', 640, 360),
      async thrown(action: () => unknown) {
        try { await action() } catch (error) {
          const { name, message } = error as Error
          return { name, message }
        }
        return null
      },
    })
  }, font)
}

test('after the graphics process restarts, no frame passes without its caption', async ({ page, browser }) => {
  await prepare(page)
  const session = await browser.newBrowserCDPSession()
  const running = page.evaluate(async (given) => {
    const { studio, font, context, picture } = globalThis as unknown as Tools
    const plan = studio.planClip(given, 'c')
    const open = () => new studio.Painter(plan, { font, images: new Map() })
    let [painter, passed, blank, lost, after] = [open(), 0, 0, 0, 0]
    const until = performance.now() + 20_000
    while (performance.now() < until && after < 20) {
      try {
        const drawn = picture()
        painter.draw(context, 3, drawn)
        const copy = new VideoFrame(context.canvas, { timestamp: 0 })
        try {
          painter.check(context)
          const seen = new OffscreenCanvas(640, 360).getContext('2d', { willReadFrequently: true })!
          seen.drawImage(copy, 0, 0)
          const { data } = seen.getImageData(0, 0, 640, 360)
          // As when the encoder is done: the copy itself can be lost after the first check.
          painter.check(context)
          let white = 0
          for (let i = 0; i < data.length; i += 4) if (data[i]! > 200) white++
          passed++
          if (white < 1000) blank++
          if (lost) after++
        } finally {
          copy.close()
        }
      } catch (error) {
        if (!(error instanceof studio.DrawingLost)) throw error
        lost++
        painter.close()
        painter = open()
      }
      await new Promise((resolve) => { setTimeout(resolve, 5) })
    }
    return { passed, blank, lost, after }
  }, project([words('t')]))
  await page.waitForTimeout(500)
  await session.send('Browser.crashGpuProcess').catch(() => {})
  const { passed, blank, lost, after } = await running
  console.log(`${passed} frames passed, ${lost} refused, ${after} after the restart`)
  expect(lost).toBeGreaterThan(0)
  expect(after).toBe(20)
  expect(blank).toBe(0)
})

test('one check finds everything that is missing, and nothing is drawn without it', async ({ page }) => {
  await prepare(page)
  const long = 'far too long '.repeat(300)
  const found = await page.evaluate(async ({ whole, tooLong }) => {
    const { studio, font, context, logo: image, picture, thrown } = globalThis as unknown as Tools
    const painter = (given: typeof whole, name: string, images: Map<string, ImageBitmap>) =>
      new studio.Painter(studio.planClip(given, 'c'), { font: name, images })
    const all = new Map([['logo', await image()]])
    const bare = painter(whole, 'Nowhere', new Map())
    const closed = await image()
    closed.close()
    const pixel = () => [...context.getImageData(5, 5, 1, 1).data]
    context.fillStyle = 'lime'
    context.fillRect(0, 0, 640, 360)
    return {
      nothing: painter(whole, font, all).problems(),
      missing: bare.problems(),
      closed: painter(whole, font, new Map([['logo', closed]])).problems(),
      closedDrawn: await thrown(() => painter(whole, font, new Map([['logo', closed]])).draw(context, 3, picture())),
      drawn: await thrown(() => bare.draw(context, 3, picture())),
      long: painter(tooLong, font, all).problems(),
      longDrawn: await thrown(() => painter(tooLong, font, all).draw(context, 3, picture())),
      untouched: pixel(),
    }
  }, { whole: project([logo, words('t')]), tooLong: project([words('a'), words('b', long)]) })
  expect(found.nothing).toEqual([])
  expect(found.missing).toEqual([{ type: 'logo', mediaId: 'logo' }, { type: 'font' }])
  expect(found.closed).toEqual([{ type: 'logo', mediaId: 'logo' }])
  expect(found.closedDrawn).toMatchObject({ name: 'NotReady' })
  expect(found.drawn).toMatchObject({ name: 'NotReady' })
  expect(found.long).toEqual([
    { type: 'caption', id: 'b', message: 'the caption is too long to fit in the frame' }])
  expect(found.longDrawn).toMatchObject({ name: 'NotReady' })
  // The frame that was there is still whole.
  expect(found.untouched).toEqual([0, 255, 0, 255])
})

test('past the end of a recording its last frame stays, and drawing nothing is refused', async ({ page }) => {
  await prepare(page)
  const { numbers, none } = await page.evaluate(async (given) => {
    const { studio, font, context, thrown } = globalThis as unknown as Tools
    const recording = await studio.Recording.open(await (await fetch('./wide.mp4')).blob())
    const painter = new studio.Painter(studio.planClip(given, 'c'), { font, images: new Map() })
    const shown: number[] = []
    for await (const sample of recording.heldFrames([57, 58, 59, 60, 61, 500])) {
      shown.push(Math.round(sample.timestamp * 30))
      ;(await studio.pictureOf(sample)).close()
    }
    for await (const sample of recording.heldFrames([800])) {
      shown.push(Math.round(sample.timestamp * 30))
      sample.close()
    }
    return { numbers: shown, none: await thrown(() => painter.draw(context, 0, null as unknown as ImageBitmap)) }
  }, project([]))
  expect(numbers).toEqual([57, 58, 59, 59, 59, 59, 59])
  expect(none!.message).toContain('heldFrames')
})

test('a damaged font or music file is named', async ({ page }) => {
  await prepare(page, false)
  const [font, music, empty] = await page.evaluate(async () => {
    const { studio, thrown } = globalThis as unknown as Tools
    const damaged = new File(['not really a file'], 'my song.mp3')
    const problem = async (action: () => Promise<unknown>) => {
      const seen = await thrown(action)
      return seen && { name: seen.name, message: seen.message }
    }
    return [
      await problem(async () => studio.loadCaptionFont(await damaged.arrayBuffer())),
      await problem(() => studio.openMusic(damaged)),
      await problem(() => studio.openMusic(new File([], 'nothing.wav'))),
    ]
  })
  expect(font).toEqual({ name: 'CantUse', message: "can't use the caption font: damaged" })
  expect(music).toEqual({ name: 'CantUse', message: "can't use my song.mp3: sound-format" })
  expect(empty).toEqual({ name: 'CantUse', message: "can't use nothing.wav: empty" })
})
