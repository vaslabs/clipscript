/**
 * Memory while saving, and whether sound and picture still belong together at the end.
 *
 *   npm run test:browser -- save-long                               10 seconds
 *   SAVES=long npm run test:browser -- save-long                    2 minutes, takes 3 or 4
 *   SAVES=long SAVE_MINUTES=5 npm run test:browser -- save-long     5 minutes, takes 5 to 9
 */
import { join } from 'node:path'
import type { Media } from '../../src/model/project.ts'
import { run, soundIn } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { badge, match, track } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { cut, projectOf } from './rendering.ts'
import { factsOf, memoryIn, openSaving, pathsIn, type Tools, fetchVideo, watching } from './saving.ts'

const folder = temporaryFolder()
const SECONDS = process.env['SAVES'] === 'long' ? Number(process.env['SAVE_MINUTES'] ?? 2) * 60 : 10
const LONG = SECONDS + 2
/** Seconds that saving may take on a busy computer. */
const MOST = 60 + 4 * SECONDS
const media: Media[] = [
  { ...match, id: 'long', name: 'long.mkv', duration: LONG },
  { ...track, id: 'music', name: 'music.wav', duration: LONG },
  { ...badge, id: 'logo', name: 'logo.png' },
]
const files = pathsIn(folder.path, media)
/** A white frame and a beep in the last seconds. */
const MARK = SECONDS - 3
test.beforeAll(() => {
  test.setTimeout(300_000)
  folder.make()
  const lit = `between(t,${MARK},${MARK + 0.1})`
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=1920x1080:r=60:d=${LONG}`,
    '-f', 'lavfi', '-i', `aevalsrc='0.8*sin(2*PI*1000*t)*${lit}':s=44100:d=${LONG}`,
    '-vf', `eq=brightness=-0.2:contrast=0.4,drawbox=t=fill:color=white:enable='between(n,${MARK * 60},${MARK * 60 + 5})',format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '12M', '-c:a', 'aac', files['long.mkv']!])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=220:r=44100:d=${LONG}`, '-af', 'volume=0.05', files['music.wav']!])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=1', '-frames:v', '1', files['logo.png']!])
})
test.afterAll(() => folder.remove())

const middle = (part: number[]) => part.toSorted((a, b) => a - b)[Math.floor(part.length / 2)]!

test(`${SECONDS} seconds stay in step to the end and need little memory`, async ({ page, browser }) => {
  test.setTimeout((MOST + 120) * 1000)
  await openSaving(page, files, projectOf({ name: 'c', parts: [cut('long', 0, SECONDS)], finish: [
    { id: 'v', type: 'vertical', fit: 'blur' }, { id: 'm', type: 'music', mediaId: 'music', volume: 0.5 },
    { id: 'l', type: 'logo', mediaId: 'logo', size: 0.1, position: 'top-left' }] }, media))
  const memory = await memoryIn(browser)
  const before = await memory()
  const started = Date.now()
  const watch = watching(memory, SECONDS > 60 ? 2000 : 500)
  let progress = 'nothing yet'
  const look = setInterval(() => {
    page.evaluate(() => JSON.stringify((globalThis as unknown as Tools).progress.at(-1)))
      .then((now) => { progress = `${now}, ${((Date.now() - started) / 1000).toFixed(0)} s after the start` }, () => {})
  }, 2000)
  let late: ReturnType<typeof setTimeout> | undefined
  const result = await Promise.race([
    page.evaluate(() => (globalThis as unknown as Tools).save()),
    new Promise<never>((_resolve, reject) => {
      late = setTimeout(() => reject(new Error(`not done after ${MOST} s; last seen: ${progress}`)), MOST * 1000)
    }),
  ]).finally(() => { clearInterval(look); clearTimeout(late) })
  const samples = watch.stop()
  const took = (Date.now() - started) / 1000
  const quarter = Math.floor(samples.length / 4)
  const [early, end] = [middle(samples.slice(quarter, 2 * quarter)), middle(samples.slice(-quarter))]
  console.log(`${SECONDS} s of video: ${took.toFixed(0)} s, ${(SECONDS * 60 / took).toFixed(0)} frames a second; memory ${before} MB before, `
    + `${early} early, ${end} late, ${Math.max(...samples)} at most; ${JSON.stringify(result)}`)
  expect(result.saved).toBe(true)
  const path = join(folder.path, 'saved.mp4')
  await fetchVideo(page, path)
  const { video, audio, length } = factsOf(path)
  expect(video['nb_read_frames']).toBe(String(SECONDS * 60))
  expect(Math.abs(length - SECONDS)).toBeLessThanOrEqual(0.03)
  expect(Math.abs(Number(audio!['duration']) - SECONDS)).toBeLessThanOrEqual(0.03)
  // The brightness of each of the last frames, in the middle.
  const from = MARK * 60 - 60
  const lights = run('ffmpeg', ['-v', 'error', '-i', path, '-vf',
    `select='gte(n,${from})',crop=300:300,scale=1:1:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'])
  expect(from + lights.findIndex((light) => light > 220)).toBe(MARK * 60)
  const { left } = soundIn(path)
  const near = (MARK - 1) * 48_000
  const beep = near + left.subarray(near).findIndex((value) => Math.abs(value) > 0.3)
  console.log(`the beep is ${((beep / 48_000 - MARK) * 1000).toFixed(1)} ms after the flash`)
  expect(Math.abs(beep / 48_000 - MARK)).toBeLessThan(0.005)
  // One picture that isn't closed each time would be 8 MB a frame.
  expect(end - early).toBeLessThan(250)
})
