/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** The preview comes back by itself after the browser's graphics process stopped. */
import type { Effect } from '../../src/model/project.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { expect, test } from './fixtures.ts'
import { makeFiles, media, openPreview, type Tools } from './previewing.ts'
import { cut, projectOf } from './rendering.ts'

// A graphics process that also works without a graphics card, because only then can it be lost.
test.use({ launchOptions: { args: [
  '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--enable-gpu-rasterization',
] } })

const folder = temporaryFolder()
let files: Record<string, string>
test.beforeAll(() => { folder.make(); files = makeFiles(folder.path) })
test.afterAll(() => folder.remove())

const logo: Effect = { id: 'l', type: 'logo', mediaId: 'logo', size: 0.1, position: 'bottom-right' }

for (const playing of [false, true]) {
  test(`after a restart the frame and its logo are there again, ${playing ? 'playing' : 'paused'}`, async ({ page, browser }) => {
    await openPreview(page, files, projectOf({ name: 'c', parts: [cut('numbers', 0, 11)], finish: [logo] }, media),
      { width: 800, height: 450 })
    await page.evaluate(async (play) => {
      const { preview, until, number, canvas } = globalThis as unknown as Tools
      const small = new OffscreenCanvas(80, 45).getContext('2d', { willReadFrequently: true })!
      const red = () => {
        small.drawImage(canvas, 0, 0, 80, 45)
        const { data } = small.getImageData(0, 0, 80, 45)
        let count = 0
        for (let i = 0; i < data.length; i += 4) if (data[i]! > 150 && data[i + 1]! < 100) count++
        return count
      }
      const lost = { count: 0 }
      canvas.addEventListener('contextlost', () => { lost.count++ })
      Object.assign(globalThis, { red, lost })
      preview.seek(60)
      await until(() => number() === 60 && red() > 5)
      if (play) {
        preview.play()
        await until(() => preview.state.frame > 80)
      }
    }, playing)
    const session = await browser.newBrowserCDPSession()
    await session.send('Browser.crashGpuProcess').catch(() => {})
    const result = await page.evaluate(async (play) => {
      const { preview, until, number, red, lost, heard, open } =
        globalThis as unknown as Tools & { red(): number; lost: { count: number } }
      await until(() => lost.count > 0)
      const right = () => {
        const shown = number()
        return shown !== null && Math.abs(shown - preview.state.frame) <= 2 && red() > 5
      }
      const back = await until(right, 8000)
      await new Promise((resolve) => { setTimeout(resolve, 1500) })
      const stayed = right()
      const state = preview.state
      const quiet = heard.slice(heard.findIndex(({ peak }) => peak > 0.2)).filter(({ peak }) => peak < 0.2).length
      preview.close()
      await new Promise((resolve) => { setTimeout(resolve, 300) })
      return { back, stayed, state, quiet: play ? quiet : 0, open }
    }, playing)
    console.log(`back after ${result.back.toFixed(0)} ms`)
    expect(result).toMatchObject({ stayed: true, quiet: 0, open: { pictures: 0, frames: 0 },
      state: { playing, problems: [] } })
    if (!playing) expect(result.state.frame).toBe(60)
  })
}
