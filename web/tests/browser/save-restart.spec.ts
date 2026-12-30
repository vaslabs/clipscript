/** If the browser's graphics process stops while a video is saved, no blank frame gets into it. */
import { join } from 'node:path'
import type { Media } from '../../src/model/project.ts'
import { makeRecording, numbersIn, run } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { badge, match } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { cut, projectOf } from './rendering.ts'
import { fetchVideo, openSaving, pathsIn, type Tools } from './saving.ts'

// A graphics process that also works without a graphics card, because only then can it be lost.
test.use({ launchOptions: { args: [
  '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--enable-gpu-rasterization',
] } })

const folder = temporaryFolder()
const media: Media[] = [
  { ...match, id: 'numbers', name: 'numbers.mkv', duration: 10 },
  { ...badge, id: 'logo', name: 'logo.png' },
]
const files = pathsIn(folder.path, media)
test.beforeAll(() => {
  folder.make()
  makeRecording(files['numbers.mkv']!, 10)
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=1', '-frames:v', '1', files['logo.png']!])
})
test.afterAll(() => folder.remove())

test('it starts again, and the video is whole', async ({ page, browser }) => {
  test.setTimeout(180_000)
  await openSaving(page, files, projectOf({ name: 'c', parts: [cut('numbers', 0, 10)],
    finish: [{ id: 'l', type: 'logo', mediaId: 'logo', size: 0.1, position: 'right' }] }, media))
  const saving = page.evaluate(() => (globalThis as unknown as Tools).save())
  await page.waitForFunction(() => (globalThis as unknown as Tools).progress.some(({ frames }) => frames > 200))
  const session = await browser.newBrowserCDPSession()
  await session.send('Browser.crashGpuProcess').catch(() => {})
  const result = await saving
  const stages = await page.evaluate(() => (globalThis as unknown as Tools).progress.map(({ stage, frames }) => `${stage} ${frames}`))
  console.log(JSON.stringify(result), stages.filter((stage) => stage.startsWith('preparing')).join())
  expect(result.saved).toBe(true)
  expect(stages.filter((stage) => stage === 'preparing 0').length).toBeGreaterThan(1)
  const path = join(folder.path, 'saved.mp4')
  await fetchVideo(page, path)
  expect(numbersIn(path, '1920:1080:0:0')).toEqual(Array.from({ length: 600 }, (_, n) => n))
  // The logo is on every frame: how red it is where the logo is.
  const reds = run('ffmpeg', ['-v', 'error', '-i', path, '-vf', 'crop=60:60:1717:510,scale=1:1:flags=area,format=rgb24',
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'])
  const missing = Array.from({ length: 600 }, (_, n) => n).filter((n) => reds[n * 3]! < 150 || reds[n * 3 + 1]! > 100)
  expect(missing).toEqual([])
})
