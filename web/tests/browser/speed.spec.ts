import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeRecording } from '../media.ts'
import { cuts, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-speed-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 60)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

test('the page can be used within a second', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Open a recording' }).waitFor()
  const ready = await page.evaluate(() => performance.now())
  console.log(`usable after ${Math.round(ready)} ms`)
  expect(ready).toBeLessThan(1000)
})

test('editing 100 cuts stays quick', async ({ page }) => {
  await openRecording(page, recording)
  for (let i = 0; i < 100; i++) await press(page, 'i', 'ArrowRight', 'ArrowRight', 'o')
  await expect(cuts(page)).toHaveCount(100)
  await press(page, 'i', 'ArrowRight', 'o')
  await expect(page.getByRole('status')).toContainText('100 cuts')
  await page.waitForTimeout(1500)

  const { slowest, long } = await page.evaluate(async () => {
    const tasks: number[] = []
    const observer = new PerformanceObserver((list) =>
      tasks.push(...list.getEntries().map((entry) => entry.duration)))
    observer.observe({ type: 'longtask' })
    const times: Record<string, number> = {}
    const keys: [string, KeyboardEventInit][] = [
      ['ArrowUp', {}], ['ArrowUp', { altKey: true }], [']', {}], ['ArrowLeft', { shiftKey: true }],
      ['Delete', {}], ['z', { ctrlKey: true }], ['ArrowDown', {}], ['ArrowDown', { altKey: true }],
    ]
    for (let round = 0; round < 5; round++) {
      for (const [key, options] of keys) {
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
        const start = performance.now()
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }))
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
        const name = `${options.altKey ? 'Alt+' : ''}${key}`
        times[name] = Math.max(times[name] ?? 0, Math.round(performance.now() - start))
      }
    }
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    return { slowest: times, long: tasks.concat(observer.takeRecords().map((e) => e.duration)) }
  })
  console.log('slowest key press to painted, in ms, with 100 cuts:', slowest, 'tasks over 50 ms:', long)
  expect(Math.max(...Object.values(slowest))).toBeLessThan(100)
  expect(long).toEqual([])
})
