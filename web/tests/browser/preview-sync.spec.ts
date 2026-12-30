/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** Sound and picture stay together, also with slow parts, other frame rates, music and a fade. */
import { readFileSync } from 'node:fs'
import type { Effect, Part } from '../../src/model/project.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { text } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { makeFiles, media, openPreview, type Tools } from './previewing.ts'
import { cut, projectOf } from './rendering.ts'

const folder = temporaryFolder()
let files: Record<string, string>
test.beforeAll(() => { folder.make(); files = makeFiles(folder.path) })
test.afterAll(() => folder.remove())

/** Set it to play for longer, to see whether anything drifts or grows. */
const MINUTES = Number(process.env['PREVIEW_MINUTES'] ?? 0)

const slow = (factor: number): Effect => ({ id: 's', type: 'slow', factor })
const round: Part[] = [
  cut('flash', 0, 6), cut('flash', 2, 5, [slow(0.5)]), cut('other', 0.5, 6.5),
  cut('other', 10, 13, [slow(0.6)]), cut('flash', 12.25, 14), cut('flash', 20, 24.5),
]
const finish: Effect[] = [
  { id: 'm', type: 'music', mediaId: 'music', volume: 0.3 },
  // Away from the middle, where the light is measured.
  text('t', 'Skill issue', { position: 'bottom', animation: 'pop' }),
  { id: 'v', type: 'vertical', fit: 'blur' }, { id: 'f', type: 'fade-out', length: 1 },
]

test('a flash is seen when its sound is heard, to the last one', async ({ page, browser }) => {
  test.setTimeout(120_000 + MINUTES * 80_000)
  const parts = Array.from({ length: Math.max(1, Math.round(MINUTES * 60 / 32)) }, (_, i) =>
    round.map((part) => ({ ...part, id: `${part.id}-${i}` }))).flat()
  await openPreview(page, files, projectOf({ name: 'c', parts, finish }, media), { width: 360, height: 640 })
  const session = await browser.newBrowserCDPSession()
  const own = await page.context().newCDPSession(page)
  /** Megabytes in use: by scripts, after cleaning up, and by all of Chrome. */
  const memory = async () => {
    await own.send('HeapProfiler.collectGarbage')
    const { usedSize } = await own.send('Runtime.getHeapUsage')
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    const all = processInfo.reduce((sum, { id }) =>
      sum + Number(/^VmRSS:\s*(\d+)/m.exec(readFileSync(`/proc/${id}/status`, 'utf8'))?.[1] ?? 0) / 1000, 0)
    return `${(usedSize / 1e6).toFixed(0)}/${all.toFixed(0)}`
  }
  const memories: string[] = []
  const watching = MINUTES ? setInterval(() => { void memory().then((one) => memories.push(one)) }, 20_000) : undefined
  const result = await page.evaluate(async () => {
    const { preview, until, light, heard, audio, open, canvas } = globalThis as unknown as Tools
    const tasks: { at: number; ms: number }[] = []
    new PerformanceObserver((list) => {
      for (const { startTime, duration } of list.getEntries()) tasks.push({ at: startTime, ms: duration })
    }).observe({ type: 'longtask' })
    await until(() => light() > 0)
    const seen: number[] = []
    const skips: number[] = []
    let [bright, most] = [false, 0]
    const watch = (at: number) => {
      // Runs after the preview has drawn for this picture of the screen.
      setTimeout(() => {
        const now = light() > 170
        if (now && !bright) seen.push(at)
        bright = now
      })
      if (preview.state.skipping) skips.push(preview.state.time)
      most = Math.max(most, open.pictures + open.frames)
      if (preview.state.playing) requestAnimationFrame(watch)
    }
    const began = performance.now()
    preview.play()
    requestAnimationFrame(watch)
    await until(() => preview.state.playing === false, 1e7)
    // When each tone came out of the speakers, by the clock of the page.
    const clicks: number[] = []
    let quietSince = -1
    for (const { at, peak, out } of heard) {
      const loud = peak > 0.45
      if (loud && at - quietSince > 0.3) clicks.push(out)
      if (loud) quietSince = at
    }
    return { seen, clicks, skips: skips.length, first: skips[0] ?? 0, final: skips.at(-1) ?? 0,
      tasks: tasks.map(({ at, ms }) => ({ at: (at - began) / 1000, ms })), most, latency: audio.outputLatency,
      size: [canvas.width, canvas.height], state: preview.state }
  })
  clearInterval(watching)
  if (MINUTES) console.log(`memory, scripts/all, in MB: ${memories.join(' ')}`)
  const { seen, clicks } = result
  const off = clicks.map((click) => {
    const near = seen.reduce((best, one) => Math.abs(one - click) < Math.abs(best - click) ? one : best, Infinity)
    return near - click
  })
  const mean = (all: number[]) => all.reduce((sum, one) => sum + one, 0) / all.length
  console.log(`${off.length} flashes over ${result.state.time.toFixed(0)} s: the picture comes ${mean(off).toFixed(1)} ms after the sound `
    + `(${Math.min(...off).toFixed(1)} to ${Math.max(...off).toFixed(1)}; one by one ${off.map((ms) => ms.toFixed(0)).join()})`)
  console.log(`skipping in ${result.skips} pictures (${result.first.toFixed(0)} to ${result.final.toFixed(0)} s); long tasks ${result.tasks.map(({ at, ms }) => `${ms.toFixed(0)} ms at ${at.toFixed(1)} s`).join() || 'none'}; `
    + `at most ${result.most} pictures open; ${result.size.join('x')}; output latency ${result.latency}`)
  expect(result.state.problems).toEqual([])
  expect(clicks.length).toBe(11 * parts.length / round.length)
  const wrong = off.filter((ms) => Math.abs(ms) >= 50)
  if (!result.skips) expect(wrong).toEqual([])
  // A computer that is too busy may leave out a flash, and must say so. The others still fit.
  else expect(wrong.length).toBeLessThan(off.length / 3)
  expect(result.size).toEqual([360, 640])
  expect(result.most).toBeLessThan(40)
  // Alone on a computer it is under 50, but tests may share theirs.
  if (!result.skips) expect(Math.max(0, ...result.tasks.map(({ ms }) => ms))).toBeLessThan(100)
})
