/* oxlint-disable unicorn/consistent-function-scoping --
   what runs in the page has to be written inside what is sent to it */
/** Saving a clip as an MP4: the whole right video, or none and a reason. */
import { createHash } from 'node:crypto'
import { createReadStream, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { SaveCheck } from '../../src/render/save.ts'
import type { Effect, Media, Part } from '../../src/model/project.ts'
import { makeRecording, measureTone, numbersIn, run, soundIn, TONE } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { badge, match, track } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { cut, projectOf } from './rendering.ts'
import { countOpen, factsOf, fetchVideo, memoryIn, openSaving, pathsIn, saveTo, spoil, stillOpen, type Tools, watching } from './saving.ts'

const folder = temporaryFolder()
const media: Media[] = [
  { ...match, id: 'numbers', name: 'numbers.mkv', duration: 20 },
  { ...match, id: 'spare', name: 'spare.mp4', duration: 20 },
  { ...track, id: 'music', name: 'music.wav', duration: 30 },
  { ...badge, id: 'logo', name: 'logo.png' },
]
const files = pathsIn(folder.path, media)
test.beforeAll(() => {
  folder.make()
  makeRecording(files['numbers.mkv']!, 20)
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:r=44100:d=30', files['music.wav']!])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=1', '-frames:v', '1', files['logo.png']!])
})
test.afterAll(() => folder.remove())

const clip = (parts: Part[], finish: Effect[] = [], facts = media) => projectOf({ name: 'c', parts, finish }, facts)
const save = (more = {}) => [(given: object) => (globalThis as unknown as Tools).save(given), more] as const
const names = () => (globalThis as unknown as Tools).names()
const SHOWN = '1920:1080:0:0'
const from = (first: number, count: number) => Array.from({ length: count }, (_, n) => first + n)

for (const target of ['clip.mp4', null]) {
  test(`every frame and all of the sound are there, ${target ? 'in a file' : 'in memory'}`, async ({ page }) => {
    await openSaving(page, files, clip([cut('numbers', 1.5, 4.5), cut('numbers', 10, 11)]), target)
    const path = join(folder.path, `whole-${target}.mp4`)
    await saveTo(page, path)
    const { video, audio, length } = factsOf(path)
    expect(video).toMatchObject({ codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p',
      color_range: 'tv', color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709',
      r_frame_rate: '60/1', avg_frame_rate: '60/1', nb_read_frames: '240' })
    expect(Number(video['start_time'])).toBe(0)
    expect(audio).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 })
    expect(Number(audio!['start_time'])).toBe(0)
    expect(Math.abs(length - 4)).toBeLessThanOrEqual(0.03)
    expect(numbersIn(path, SHOWN)).toEqual([...from(90, 180), ...from(600, 60)])
    const { left, right } = soundIn(path)
    const tone = measureTone(left.subarray(4800, 187_200), TONE.left)
    expect(Math.abs(tone.level - TONE.level)).toBeLessThan(0.01)
    // The other side starts to sound half a second into the clip.
    expect(right.findIndex((value) => Math.abs(value) > TONE.level / 2) / 48_000).toBeCloseTo(0.5, 2)
    // What players need comes first, so that a video on the web starts at once.
    const start = run('head', ['-c', '64', path]).toString('latin1')
    expect(start).toContain('moov')
    // Chrome plays it as well, to its end.
    const played = await page.evaluate(async () => {
      const { result } = globalThis as unknown as Tools
      if (!result?.saved) throw new Error('there is no video')
      const element = document.createElement('video')
      element.src = URL.createObjectURL(result.video)
      element.muted = true
      document.body.append(element)
      await element.play()
      await new Promise((resolve) => { element.addEventListener('ended', resolve) })
      return { duration: element.duration, size: [element.videoWidth, element.videoHeight],
        shown: element.getVideoPlaybackQuality().totalVideoFrames, error: element.error }
    })
    expect(played).toMatchObject({ size: [1920, 1080], error: null })
    expect(Math.abs(played.duration - 4)).toBeLessThanOrEqual(0.03)
    expect(played.shown).toBeGreaterThan(100)
  })
}

test('it says how far it is and how long it will take', async ({ page }) => {
  await openSaving(page, files, clip([cut('numbers', 0, 15)]))
  const { progress, times } = await page.evaluate(async () => {
    const tools = globalThis as unknown as Tools
    const at: number[] = []
    const { push } = tools.progress
    tools.progress.push = (...all) => { at.push(performance.now()); return push.apply(tools.progress, all) }
    await tools.save()
    return { progress: tools.progress, times: at }
  })
  expect(progress[0]).toMatchObject({ stage: 'preparing', secondsLeft: null })
  expect(progress.at(-1)).toMatchObject({ stage: 'finishing', frames: 900, frameCount: 900 })
  const counts = progress.map(({ frames }) => frames)
  expect(counts).toEqual(counts.toSorted((a, b) => a - b))
  const end = times.at(-1)!
  // From halfway on, what it says is about right.
  const halfway = progress.findIndex(({ frames }) => frames > 450)
  const [said, left] = [progress[halfway]!.secondsLeft!, (end - times[halfway]!) / 1000]
  console.log(`halfway it said ${said.toFixed(1)} s, and it took ${left.toFixed(1)} s`)
  expect(said).toBeGreaterThan(left / 2)
  expect(said).toBeLessThan(left * 2)
})

const sizes = () => (async ({ request }) => (await request.target!.getFile()).size)(globalThis as unknown as Tools)

test('cancelling leaves the target empty, and what others stored as it was', async ({ page }) => {
  await countOpen(page)
  await openSaving(page, files, clip([cut('numbers', 0, 15)]), 'new.mp4', ['older.mp4'])
  const stopped = await page.evaluate(...save({ stopAt: 100 }))
  expect(stopped).toEqual({ saved: false, why: { type: 'cancelled' }, message: 'Stopped. No video was saved.' })
  expect(await page.evaluate(sizes)).toBe(0)
  const before = await page.evaluate(() => (globalThis as unknown as Tools).save({ signal: AbortSignal.abort() }))
  expect(before).toMatchObject({ saved: false, why: { type: 'cancelled' } })
  expect(await page.evaluate(names)).toEqual(['new.mp4', 'older.mp4'])
  // Nothing goes on in the background either.
  await expect.poll(() => page.workers().length).toBe(0)
  // What the workers had open went with them.
  await expect.poll(async () => (await page.evaluate(stillOpen)).page).toBe(0)
})

test('a clip that lacks something is refused, and all of it is named', async ({ page }) => {
  const text = { id: 't', type: 'text', words: 'Γειά 你好', position: 'top', animation: 'pop', size: 'big', color: '#ffffff' } as Effect
  await openSaving(page, { 'numbers.mkv': files['numbers.mkv']! }, clip([cut('numbers', 0, 1), cut('spare', 0, 1)], [
    { id: 'm', type: 'music', mediaId: 'music', volume: 0.5 },
    { id: 'l', type: 'logo', mediaId: 'logo', size: 0.1, position: 'top-left' }, text]))
  const result = await page.evaluate(...save())
  if (result.saved || result.why.type !== 'problems') throw new Error(JSON.stringify(result))
  expect(result.why.problems.map(({ type }) => type).toSorted()).toEqual(['caption', 'logo', 'recording', 'sound'])
  for (const name of ['spare.mp4', 'music.wav', 'logo.png']) expect(result.message).toContain(name)
  expect(await page.evaluate(sizes)).toBe(0)
})

test('a song that is muted anyway may be missing', async ({ page }) => {
  await openSaving(page, { 'numbers.mkv': files['numbers.mkv']! }, clip([cut('numbers', 0, 1)],
    [{ id: 'm', type: 'music', mediaId: 'music', volume: 0.5 }, { id: 'q', type: 'mute' }]))
  await saveTo(page, join(folder.path, 'muted.mp4'))
})

test('too long, too big for memory, and noise removal are known before', async ({ page }) => {
  const long = media.map((one) => one.id === 'numbers' ? { ...one, duration: 2000 } : one)
  await openSaving(page, files, clip([cut('numbers', 0, 760, [{ id: 'd', type: 'denoise', mode: 'normal' } as unknown as Effect])], [], long), null)
  // The file is really 20 s long, which is another problem.
  const [check, shorter] = await page.evaluate(async () => {
    const { studio, request } = globalThis as unknown as Tools
    const project = structuredClone(request.project)
    project.clips[0]!.parts[0]!.end = 590
    return [await studio.checkSave(request), await studio.checkSave({ ...request, project })]
  })
  const others = ({ problems }: SaveCheck) => problems.filter(({ type }) => type !== 'too-short')
  expect(check!.skipsDenoise).toBe(true)
  expect(others(check!)).toEqual([{ type: 'too-long', duration: 760 }])
  expect(others(shorter!)).toEqual([{ type: 'too-big', bytes: shorter!.bytes }])
  const { message } = await page.evaluate(...save()) as { message: string }
  expect(message).toContain('This clip is 12:40 long. Videos saved here can be up to 10 minutes. '
    + 'Shorten it, or export the zip and run its script.')
})

for (const how of ['changed', 'deleted'] as const) {
  test(`a recording that is ${how} meanwhile ends it`, async ({ page }) => {
    // Much more than is read ahead.
    run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=60:d=20', '-f', 'lavfi',
      '-i', 'sine=d=20', '-vf', 'noise=alls=30:allf=t,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-b:v', '80M', files['spare.mp4']!])
    await countOpen(page)
    await openSaving(page, files, clip([cut('spare', 0, 20)]))
    const saving = page.evaluate(...save())
    await page.waitForFunction(() => (globalThis as unknown as Tools).progress.some(({ frames }) => frames > 60))
    if (how === 'changed') spoil(files['spare.mp4']!)
    else rmSync(files['spare.mp4']!)
    expect(await saving).toEqual({ saved: false, why: { type: 'file-changed', mediaId: 'spare' },
      message: 'spare.mp4 was moved, changed or deleted. Choose it again.' })
    expect(await page.evaluate(sizes)).toBe(0)
    // The sound notices first, and then the worker is ended with all that it has.
    expect((await page.evaluate(stillOpen)).page).toBe(0)
    rmSync(files['spare.mp4']!, { force: true })
  })
}

test('a full disk ends it', async ({ page }) => {
  await openSaving(page, files, clip([cut('numbers', 0, 20)]), 'new.mp4', ['older.mp4'])
  const session = await page.context().newCDPSession(page)
  await session.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 1_500_000 })
  expect(await page.evaluate(...save())).toEqual({ saved: false, why: { type: 'disk-full' },
    message: "There isn't enough room to make the video. Free some disk space, and try again." })
  expect(await page.evaluate(names)).toEqual(['new.mp4', 'older.mp4'])
  expect(await page.evaluate(sizes)).toBe(0)
})

test('a tab in the background goes on at the same speed', async ({ page }) => {
  await openSaving(page, files, clip([cut('numbers', 0, 6, [{ id: 's', type: 'slow', factor: 0.5 }])]))
  const [awake, asleep] = await page.evaluate(async () => {
    const tools = globalThis as unknown as Tools
    const timed = async () => {
      const start = performance.now()
      const result = await tools.save()
      if (!result.saved) throw new Error(result.message)
      return performance.now() - start
    }
    const before = await timed()
    // Only an empty file is accepted.
    await (await tools.request.target!.createWritable()).close()
    // As in a tab that has been in the background for a while: timers once a minute, no drawing.
    const timer = globalThis.setTimeout.bind(globalThis)
    const slower = (then: () => void, delay = 0) => timer(then, Math.max(60_000, delay))
    globalThis.setTimeout = slower as unknown as typeof setTimeout
    globalThis.requestAnimationFrame = () => 0
    return [before, await timed()]
  })
  console.log(`awake ${awake!.toFixed(0)} ms, asleep ${asleep!.toFixed(0)} ms`)
  expect(asleep).toBeLessThan(awake! * 1.7 + 1000)
})

test('without an encoder it says so, and tries another when one stops', async ({ page }) => {
  await countOpen(page, `if (self.name === 'none') delete globalThis.VideoEncoder
    else if (self.name) {
      const { encode, configure } = VideoEncoder.prototype
      let count = 0, wrong = false
      VideoEncoder.prototype.configure = function (config) {
        wrong = self.name === 'all' || config.hardwareAcceleration !== 'prefer-software'
        return configure.call(this, config)
      }
      VideoEncoder.prototype.encode = function (...all) {
        if (wrong && ++count > 100) throw new DOMException('it stopped', 'EncodingError')
        return encode.apply(this, all)
      }
    }`)
  await openSaving(page, files, clip([cut('numbers', 0, 4)]))
  const results = await page.evaluate(async () => {
    const tools = globalThis as unknown as Tools & { wrong: string }
    const found = []
    for (tools.wrong of ['none', 'all', 'first']) {
      tools.request.target = await tools.folder.getFileHandle('clip.mp4', { create: true })
      found.push(await tools.save())
    }
    return { none: found[0], never: found[1], second: found[2] }
  })
  expect(results.none).toMatchObject({ saved: false, why: { type: 'problems', problems: [{ type: 'picture-encoder' }] } })
  expect(results.never).toMatchObject({ saved: false, why: { type: 'picture-encoder' } })
  expect(results.second).toMatchObject({ saved: true })
  // Both encoders stopped, then the first of two, and the last one got to the end.
  expect(await page.evaluate(stillOpen)).toEqual({ page: 0, workers: ['failed: 0', 'failed: 0', 'failed: 0', 'done: 0'] })
  await fetchVideo(page, join(folder.path, 'second.mp4'))
  expect(numbersIn(join(folder.path, 'second.mp4'), SHOWN)).toEqual(from(0, 240))
})

for (const [what, code] of Object.entries({
  // As if the graphics process had stopped, without leaving a crash on this computer.
  'the graphics stop': `const read = OffscreenCanvasRenderingContext2D.prototype.getImageData
    let count = 0
    OffscreenCanvasRenderingContext2D.prototype.isContextLost = () => count > 50
    OffscreenCanvasRenderingContext2D.prototype.getImageData = function (...all) {
      count++
      return read.apply(this, all)
    }`,
  'a picture can not be read': `const { decode } = VideoDecoder.prototype
    let count = 0
    VideoDecoder.prototype.decode = function (chunk) {
      if (++count > 50) throw new DOMException('it is damaged', 'EncodingError')
      return decode.call(this, chunk)
    }`,
})) {
  test(`every picture is closed when ${what}`, async ({ page }) => {
    await countOpen(page, code)
    await openSaving(page, files, clip([cut('numbers', 0, 4)]))
    expect(await page.evaluate(...save())).toMatchObject({ saved: false })
    const { page: here, workers } = await page.evaluate(stillOpen)
    expect(here).toBe(0)
    expect(workers.length).toBeGreaterThan(0)
    for (const one of workers) expect(one).toBe('failed: 0')
  })
}

for (const silent of [false, true]) {
  test(`when nothing happens any more it ends, ${silent ? 'and names a file that does not answer' : 'too'}`, async ({ page }) => {
    await openSaving(page, files, clip([cut('numbers', 0, 4)]))
    const result = await page.evaluate(async (hangs) => {
      const tools = globalThis as unknown as Tools
      // Everything is ready, but the pictures never come.
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (this: Worker, message: { type: string }) {
        if (message.type !== 'room') post.call(this, message)
        else if (hangs) tools.request.files.recordings.get('numbers')!.slice = () =>
          ({ arrayBuffer: () => new Promise(() => {}) }) as unknown as Blob
      } as typeof post
      return tools.save({ patience: 3000 })
    }, silent)
    expect(result).toMatchObject({ saved: false, why: silent ? { type: 'file-silent', mediaId: 'numbers' } : { type: 'stuck' } })
    expect(await page.evaluate(sizes)).toBe(0)
  })
}

test('the worker is under the policy of the page', async ({ page, trouble }) => {
  await openSaving(page, files, clip([cut('numbers', 0, 15)]))
  const saving = page.evaluate(...save({ stopAt: 300 }))
  await page.waitForFunction(() => (globalThis as unknown as Tools).progress.some(({ frames }) => frames > 60))
  const blocked = await Promise.all(page.workers().map((worker) => worker.evaluate(async () => {
    const violations: string[] = []
    addEventListener('securitypolicyviolation', (event) => {
      violations.push((event as SecurityPolicyViolationEvent).effectiveDirective)
    })
    const outcome = await fetch('https://other.example/').then(() => 'sent', () => 'refused')
    await new Promise((resolve) => { setTimeout(resolve, 50) })
    return { outcome, violations }
  })))
  await saving
  expect(blocked.length).toBeGreaterThan(0)
  for (const one of blocked) expect(one).toEqual({ outcome: 'refused', violations: ['connect-src'] })
  for (const error of trouble.errors.splice(0)) expect(error).toMatch(/other\.example/)
})

test('a target that is not a new file of our own is refused, and not touched', async ({ page }) => {
  await openSaving(page, files, clip([cut('numbers', 0, 2)]), 'new.mp4', ['older.mp4'])
  const found = await page.evaluate(async () => {
    const tools = globalThis as unknown as Tools
    const root = tools.folder
    const touched: string[] = []
    const watched = (handle: FileSystemFileHandle) => {
      Object.assign(handle, { createWritable: () => { touched.push(handle.name); return Promise.reject(new Error('no')) },
        remove: () => { touched.push(handle.name); return Promise.resolve() } })
      return handle
    }
    // One with something in it, and one that the browser doesn't have in its own storage. The
    // second is empty, because that is what choosing a file to save to does to it.
    const older = watched(await root.getFileHandle('older.mp4'))
    const picked = watched(await root.getFileHandle('new.mp4'))
    const resolve = FileSystemDirectoryHandle.prototype.resolve
    FileSystemDirectoryHandle.prototype.resolve = function (one) {
      return one === picked ? Promise.resolve(null) : resolve.call(this, one)
    }
    const results = []
    for (const target of [older, picked]) {
      tools.request.target = target
      results.push(await tools.save())
    }
    return { results, touched, text: await (await older.getFile()).text() }
  })
  for (const one of found.results) expect(one).toMatchObject({ saved: false, why: { type: 'not-ours' } })
  expect(found).toMatchObject({ touched: [], text: 'an older file' })
  expect(await page.evaluate(names)).toEqual(['new.mp4', 'older.mp4'])
})

// SAVES=long takes 1 GB.
const MEGABYTES = process.env['SAVES'] === 'long' ? 1024 : 64
test(`a download of ${MEGABYTES} MB from the browser's own storage is right in every byte`, async ({ page, browser }) => {
  test.setTimeout(180_000)
  await openSaving(page, {}, clip([]))
  const sent = await page.evaluate(async (count) => {
    const tools = globalThis as unknown as Tools
    const writable = await tools.request.target!.createWritable()
    const piece = new Uint8Array(2 ** 20)
    for (let i = 0; i < piece.length; i += 65_536) crypto.getRandomValues(piece.subarray(i, i + 65_536))
    for (let n = 0; n < count; n++) {
      // Every piece is different, so that a lost or doubled one shows.
      new DataView(piece.buffer).setUint32(0, n)
      await writable.write(piece)
    }
    await writable.close()
    const video = await tools.request.target!.getFile()
    tools.result = { saved: true, video, bytes: video.size }
    let text = ''
    for (let i = 0; i < piece.length; i += 8192) text += String.fromCharCode(...piece.subarray(i, i + 8192))
    return { size: video.size, piece: btoa(text) }
  }, MEGABYTES)
  expect(sent.size).toBe(MEGABYTES * 2 ** 20)
  const piece = Buffer.from(sent.piece, 'base64')
  const wanted = createHash('sha256')
  for (let n = 0; n < MEGABYTES; n++) {
    piece.writeUInt32BE(n, 0)
    wanted.update(piece)
  }
  const memory = await memoryIn(browser)
  const before = await memory() ?? 0
  const watch = watching(memory, 100)
  const path = join(folder.path, 'big.bin')
  await fetchVideo(page, path)
  const most = Math.max(before, ...watch.stop())
  const got = createHash('sha256')
  for await (const some of createReadStream(path)) got.update(some as Buffer)
  rmSync(path)
  expect(got.digest('hex')).toBe(wanted.digest('hex'))
  console.log(`memory ${before} MB before the download, ${most} MB at most`)
  if (MEGABYTES > 500) expect(most - before).toBeLessThan(300)
})
