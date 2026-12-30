/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** Recordings that can't be read all the way: nothing wrong is saved, and nothing hangs. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Media } from '../../src/model/project.ts'
import { makeRecording, numbersIn, run } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { match, track } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { openPreview, type Tools as PreviewTools } from './previewing.ts'
import { cut, FONT, openStudio, projectOf } from './rendering.ts'
import { countOpen, fetchVideo, openSaving, stillOpen, type Tools } from './saving.ts'

const folder = temporaryFolder()
const at = (name: string) => join(folder.path, name)
/** Its middle, from 8 s on, is overwritten: this share of the file, with noise or with nothing. */
const HARMED: [name: string, share: number, how: 'noise' | 'zeros'][] =
  [['little.mkv', 0.03, 'noise'], ['much.mkv', 0.2, 'noise'], ['empty.mkv', 0.03, 'zeros'],
    ['little.mp4', 0.03, 'noise'], ['empty.mp4', 0.03, 'zeros']]
const media: Media[] = [
  ...HARMED.map(([name]) => ({ ...match, id: name, name, duration: 20 })),
  { ...match, id: 'short', name: 'short.mp4', duration: 20 },
  { ...match, id: 'vp9', name: 'vp9.webm', duration: 3, fps: [30, 1] },
  { ...track, id: 'music', name: 'music.wav', duration: 30 },
]
const files = Object.fromEntries(media.map(({ name }) => [name, at(name)]))
const clip = (...parts: Parameters<typeof cut>[]) => projectOf({ name: 'c', parts: parts.map((one) => cut(...one)) }, media)
const save = () => (globalThis as unknown as Tools).save()

/** Pictures that need as many bytes as those of a camera. */
const CAMERA = ['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=60:d=20', '-f', 'lavfi', '-i', 'sine=f=440:d=20:r=48000',
  '-vf', 'noise=alls=14:allf=t,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '12M', '-g', '120', '-c:a', 'aac']

test.beforeAll(() => {
  test.setTimeout(120_000)
  folder.make()
  run('ffmpeg', ['-v', 'error', '-y', ...CAMERA, at('good.mkv')])
  run('ffmpeg', ['-v', 'error', '-y', '-i', at('good.mkv'), '-c', 'copy', at('good.mp4')])
  for (const [name, share, how] of HARMED) {
    const bytes = readFileSync(at(`good${name.slice(-4)}`))
    const from = Math.floor(bytes.length * 0.4)
    const count = Math.floor(bytes.length * share)
    // Always the same noise.
    let seed = 7
    for (let i = from; i < from + count; i++) {
      seed = Math.imul(seed, 1_103_515_245) + 12_345 >>> 0
      bytes[i] = how === 'noise' ? seed >>> 16 & 255 : 0
    }
    writeFileSync(at(name), bytes)
  }
  makeRecording(at('short.mp4'), 5)
  makeRecording(at('numbers.mkv'), 3)
  run('ffmpeg', ['-v', 'error', '-y', '-i', at('numbers.mkv'), '-r', '30', '-c:v', 'libvpx-vp9', '-deadline', 'realtime',
    '-cpu-used', '8', '-b:v', '4M', '-c:a', 'libopus', at('vp9.webm')])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:r=44100:d=30', at('music.wav')])
})
test.afterAll(() => folder.remove())

for (const [name] of HARMED) {
  test(`${name} is refused where it is damaged, and saved where it is not`, async ({ page }) => {
    await countOpen(page)
    await openSaving(page, files, clip([name, 1, 2], [name, 5, 15]))
    const started = Date.now()
    expect(await page.evaluate(save)).toEqual({ saved: false, why: { type: 'file-damaged', mediaId: name },
      message: `Part of ${name} can't be read. It may be damaged.` })
    // Before anything is drawn.
    expect(Date.now() - started).toBeLessThan(8000)
    expect(await page.evaluate(() => (globalThis as unknown as Tools).progress.at(-1)!.frames)).toBe(0)
    const { page: here, workers } = await page.evaluate(stillOpen)
    expect(here).toBe(0)
    // In an MP4 the sound can fail first, and then the worker is ended with all that it has.
    if (name.endsWith('.mkv')) expect(workers).toEqual(['failed: 0'])
    await openSaving(page, files, clip([name, 1, 2], [name, 18, 19]))
    expect(await page.evaluate(save)).toMatchObject({ saved: true })
  })
}

test('a recording that ends before a cut does is named', async ({ page }) => {
  await openSaving(page, files, clip(['short', 1, 2], ['short', 4, 9]))
  expect(await page.evaluate(save)).toMatchObject({ saved: false,
    why: { type: 'problems', problems: [{ type: 'too-short', mediaId: 'short', duration: 5, end: 9 }] },
    message: 'short.mp4 is only 0:05 long, but a cut goes on to 0:09. Choose the whole file again, or shorten the cut.' })
  // Up to its last frame there is nothing wrong.
  await openSaving(page, files, clip(['short', 4, 5.01]))
  expect(await page.evaluate(save)).toMatchObject({ saved: true })
})

test('a song that never answers is named', async ({ page }) => {
  const project = projectOf({ name: 'c', parts: [cut('vp9', 0, 2)],
    finish: [{ id: 'm', type: 'music', mediaId: 'music', volume: 0.5 }] }, media)
  await openSaving(page, files, project)
  expect(await page.evaluate(() => {
    const tools = globalThis as unknown as Tools
    ;(tools.request.files.music as Map<string, unknown>).set('music', () => new Promise(() => {}))
    return tools.save({ patience: 3000 })
  })).toEqual({ saved: false, why: { type: 'file-silent', mediaId: 'music' },
    message: "music.wav doesn't answer. Check the disk that it is on, and try again." })
})

/** As with some graphics cards, whose decoder says that it can and then fails. */
const CARD_FAILS = `{
  const { configure, decode } = VideoDecoder.prototype
  const failing = new WeakSet()
  let count = 0
  VideoDecoder.prototype.configure = function (config) {
    if (config.hardwareAcceleration !== 'prefer-software') failing.add(this)
    return configure.call(this, config)
  }
  VideoDecoder.prototype.decode = function (chunk) {
    if (failing.has(this) && ++count > 40) throw new DOMException('Decoding error.', 'EncodingError')
    return decode.call(this, chunk)
  }
}`
test('if the graphics card can not decode VP9 after all, the processor does', async ({ page }) => {
  await countOpen(page, CARD_FAILS)
  await openSaving(page, files, clip(['vp9', 0, 3]))
  expect(await page.evaluate(save)).toMatchObject({ saved: true })
  expect(await page.evaluate(stillOpen)).toEqual({ page: 0, workers: ['done: 0'] })
  await fetchVideo(page, at('vp9.mp4'))
  expect(numbersIn(at('vp9.mp4'), '1920:1080:0:0')).toEqual(numbersIn(at('vp9.webm'), '1920:1080:0:0').slice(0, 90))
})

/** Whole, however strange they look. */
const STRANGE: Record<string, string[]> = {
  // A screen on which nothing happens for a while, beside a lot of sound.
  'still.mkv': ['-t', '8', '-vf', "select='lt(t,2)+gt(t,6)'", '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'pcm_s16le'],
  'still.mp4': ['-t', '8', '-vf', "select='lt(t,2)+gt(t,6)'", '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac'],
  'pieces.mp4': ['-t', '8', '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov'],
  'b-frames.mkv': ['-t', '4', '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '3', '-c:a', 'aac'],
  'live.webm': ['-t', '4', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '8M', '-c:a', 'libopus', '-live', '1'],
  'phone.mov': ['-t', '4', '-c', 'copy'],
}
test('files that are whole are never taken for damaged ones', async ({ page }) => {
  test.setTimeout(120_000)
  const names = ['good.mkv', 'good.mp4', ...Object.keys(STRANGE)]
  for (const [name, options] of Object.entries(STRANGE))
    run('ffmpeg', ['-v', 'error', '-y', '-i', at('good.mkv'), ...options, at(name)])
  await openStudio(page, Object.fromEntries(names.map((name) => [name, at(name)])))
  const whole = await page.evaluate(async (all) => {
    const { studio } = globalThis as unknown as Tools
    const found: [string, boolean][] = []
    for (const name of all) {
      const recording = await studio.Recording.open(await (await fetch(`./${name}`)).blob())
      found.push([name, await recording.isWhole(0, Math.round(recording.duration * recording.fps) - 1)])
      recording.close()
    }
    return found
  }, names)
  expect(whole).toEqual(names.map((name) => [name, true]))
})

test('it is known which recordings are HDR', async ({ page }) => {
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=0xC03020:s=640x360:r=30:d=1', '-vf',
    'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv',
    '-c:v', 'libvpx-vp9', '-profile:v', '2', '-deadline', 'realtime', '-cpu-used', '8', at('hlg.webm')])
  await openStudio(page, { 'hlg.webm': at('hlg.webm'), 'vp9.webm': at('vp9.webm') })
  expect(await page.evaluate(async () => {
    const { studio } = globalThis as unknown as Tools
    return Promise.all(['hlg.webm', 'vp9.webm'].map(async (name) =>
      (await studio.Recording.open(await (await fetch(`./${name}`)).blob())).isHdr))
  })).toEqual([true, false])
})

test('the preview leaves a damaged part when the person does, and gives up in one', async ({ page }) => {
  await openPreview(page, { font: FONT, 'much.mkv': at('much.mkv') },
    projectOf({ name: 'c', parts: [cut('much.mkv', 1, 15)] }, media.filter(({ id }) => id === 'much.mkv')))
  const seen = await page.evaluate(async () => {
    const { preview, canvas, until } = globalThis as unknown as PreviewTools
    const busy: { end: number; ms: number }[] = []
    new PerformanceObserver((list) => {
      for (const { startTime, duration } of list.getEntries()) busy.push({ end: startTime + duration, ms: duration })
    }).observe({ entryTypes: ['longtask'] })
    const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
    const picture = () => canvas.toDataURL()
    /** The longest that the page was stuck in the next two seconds. */
    const stuck = async () => {
      const from = performance.now()
      await pause(2000)
      return Math.max(0, ...busy.filter(({ end }) => end > from + 100).map(({ ms }) => ms))
    }
    preview.seek(60)
    await pause(1000)
    const good = picture()
    preview.seek(30)
    await pause(1000)
    // In the middle of what is damaged.
    preview.seek(9 * 60)
    await pause(2000)
    preview.seek(60)
    const back = await until(() => picture() === good, 10_000)
    // The last search for a picture can't be stopped halfway.
    await pause(1000)
    const after = await stuck()
    preview.seek(9 * 60)
    const told = await until(() => preview.state.problems.some(({ type }) => type === 'recording'), 15_000)
    const still = await stuck()
    preview.seek(60)
    await until(() => picture() === good, 10_000)
    // One that it has to read.
    preview.seek(200)
    await until(() => !preview.state.problems.length, 5000)
    return { back, after, told, still, problems: preview.state.problems }
  })
  console.log(JSON.stringify(seen))
  expect(seen.back).toBeLessThan(3000)
  expect(seen.after).toBeLessThan(200)
  expect(seen.told).toBeLessThan(8000)
  expect(seen.still).toBeLessThan(200)
  expect(seen.problems).toEqual([])
})
