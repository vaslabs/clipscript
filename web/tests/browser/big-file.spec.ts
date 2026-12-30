import { readFileSync, readdirSync } from 'node:fs'
import { run } from '../media.ts'
import { expect, numberIn, open, seek, test } from './fixtures.ts'

/**
 * Only for a developer's machine: BIG_FILE is a recording of several gigabytes, made by
 * repeating one from tests/media.ts, and BIG_FILE_FRAMES is how many frames were repeated.
 */
const path = process.env['BIG_FILE']
const repeated = Number(process.env['BIG_FILE_FRAMES'])

/** Memory of all of this test's Chrome processes in MB, counting shared memory once. */
function memory(): number {
  const parents = new Map<number, number>()
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, 'utf8')
      parents.set(Number(entry), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]))
    } catch {} // It has just ended.
  }
  const ours = (pid: number): boolean =>
    pid === process.pid || (parents.has(pid) && ours(parents.get(pid)!))
  let total = 0
  for (const pid of parents.keys()) {
    if (pid === process.pid || !ours(pid)) continue
    try {
      total += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))![1])
    } catch {}
  }
  return total / 1024
}

test('a very large recording stays out of memory', async ({ page }) => {
  test.skip(!path, 'set BIG_FILE to run this')
  test.setTimeout(180_000)
  // Repeating a file leaves small gaps, so ask ffprobe which frame is shown at each moment.
  const times = run('ffprobe', [
    ...['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path!],
  ])
    .toString()
    .trim()
    .split('\n')
    .map(parseFloat)
    .toSorted((a, b) => a - b)
  const numberAt = (time: number) => times.findLastIndex((from) => from <= time) % repeated

  await page.goto('./proof.html')
  const before = memory()
  let most = 0
  const watch = setInterval(() => (most = Math.max(most, memory())), 200)
  const started = Date.now()
  await open(page, path!)
  const opened = Date.now() - started
  const length = await page.locator('video').evaluate((v) => (v as HTMLVideoElement).duration)

  // Jumps all over the file, ending near its end.
  const frameFor = (i: number) => Math.floor(length * 60 * (i === 199 ? 0.995 : (i * 0.618) % 0.99))
  const waits: number[] = []
  const settled: number[] = []
  for (let i = 0; i < 200; i++) {
    const from = Date.now()
    await seek(page, (frameFor(i) + 0.5) / 60)
    waits.push(Date.now() - from)
    if (i % 20 === 19) settled.push(Math.round(memory()))
  }
  const seeking = most

  // Chrome caches pictures drawn on a canvas, up to about 500 MB, so checking the frames
  // is kept apart from measuring the jumps.
  const wrong: string[] = []
  let checked = 0
  for (let i = 4; i < 200; i += 5) {
    const frame = frameFor(i)
    // The gaps can put a moment exactly between two frames, and then either is right.
    if (times.some((from) => Math.abs(from - (frame + 0.5) / 60) < 0.0015)) continue
    checked++
    await seek(page, (frame + 0.5) / 60)
    const shown = await numberIn(page, 'video')
    await page.getByLabel('Frame').fill(String(frame))
    await page.getByRole('button', { name: 'Read frame' }).click()
    await expect(page.getByRole('status')).toHaveText(`Frame ${frame}`)
    const read = await numberIn(page, 'canvas')
    const expected = numberAt((frame + 0.5) / 60)
    if (shown !== expected || read !== expected)
      wrong.push(`${frame}: expected ${expected}, player ${shown}, reader ${read}`)
  }
  clearInterval(watch)
  const sorted = waits.toSorted((a, b) => a - b)
  console.log(
    `${Math.round(length)} s long, ready in ${opened} ms; a jump took ${sorted[100]} ms (middle) ` +
      `and ${sorted[199]} ms (longest)\nmemory: ${Math.round(before)} MB before, ` +
      `${Math.round(seeking)} MB at most in 200 jumps (${settled.join(' ')}), ` +
      `${Math.round(most)} MB at most when frames were also drawn`,
  )
  expect(wrong).toEqual([])
  expect(checked).toBeGreaterThan(12)
  expect(seeking).toBeGreaterThan(before)
  expect(seeking).toBeLessThan(1024)
})
