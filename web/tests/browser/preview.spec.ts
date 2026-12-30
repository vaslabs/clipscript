/* oxlint-disable unicorn/consistent-function-scoping, require-yield --
   what runs in the page has to be written inside what is sent to it */
/** The clip preview: the right frame after every jump and edit, and playing that keeps up. */
import type { Effect, Project } from '../../src/model/project.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { text } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { makeFiles, media, openPreview, type Tools } from './previewing.ts'
import { cut, projectOf } from './rendering.ts'

const folder = temporaryFolder()
let files: Record<string, string>
test.beforeAll(() => { folder.make(); files = makeFiles(folder.path) })
test.afterAll(() => folder.remove())

const slow = (factor: number): Effect => ({ id: 's', type: 'slow', factor })
const small = (words = 'Skill issue') => text('t', words, { animation: 'none', position: 'top-left', size: 'small' })
const clip = (parts: Project['clips'][0]['parts'], finish: Effect[] = []) => projectOf({ name: 'c', parts, finish }, media)

test('a jump shows exactly the planned frame, and so does one step', async ({ page }) => {
  // The number says which frame of the recording it is.
  const project = clip([cut('numbers', 1, 4), cut('numbers', 6, 8, [slow(0.5)]), cut('numbers', 0.5, 2)])
  await openPreview(page, files, project)
  const result = await page.evaluate(async (given) => {
    const { studio, preview, number, until, states } = globalThis as unknown as Tools
    const plan = studio.planClip(given, 'c')
    const wanted = (n: number) => plan.frameAt(n).sourceFrame
    await until(() => number() === wanted(0))
    const jumps: number[] = []
    for (const n of [200, 5, 179, 180, 181, 300, 419, 420, plan.frameCount - 1, 90]) {
      preview.seek(n)
      jumps.push(await until(() => number() === wanted(n)))
      // It must also stay there.
      await new Promise((resolve) => { setTimeout(resolve, 30) })
      if (number() !== wanted(n) || preview.state.frame !== n) throw new Error(`left ${n} again`)
    }
    const steps: number[] = []
    for (const by of [1, 1, 1, -1, -1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]) {
      const to = preview.state.frame + by
      preview.step(by)
      steps.push(await until(() => number() === wanted(to)))
    }
    // Many jumps in a row, some of them in the same task.
    const seen = new Set([number()])
    for (let n = 0; n < 60; n++) {
      preview.seek(110 + n * 5)
      if (n % 4 === 0) await new Promise((resolve) => { setTimeout(resolve, 1) })
      seen.add(number())
    }
    const last = await until(() => { seen.add(number()); return number() === wanted(405) })
    // A key that is held down: each step back shows, also those that aren't kept yet.
    preview.seek(400)
    await until(() => number() === wanted(400))
    const back = performance.now()
    const held: number[] = []
    for (let i = 1; i <= 30; i++) {
      preview.step(-1)
      await until(() => number() === wanted(400 - i))
      held.push(performance.now() - back)
    }
    preview.seekTo(1.5)
    await until(() => number() === wanted(90))
    return { jumps, steps, last, held: held.at(-1)! / 30, seen: [...seen].slice(1), asked: Array.from({ length: 60 }, (_, n) => wanted(110 + n * 5)), time: preview.state.time,
      playing: states.some(({ playing }) => playing) }
  }, project)
  const most = (times: number[]) => Math.max(...times).toFixed(0)
  console.log(`jumps: at most ${most(result.jumps)} ms, steps ${most(result.steps)} ms, last of many ${result.last.toFixed(0)} ms, `
    + `each of 30 steps back ${result.held.toFixed(0)} ms (${result.jumps.map((ms) => ms.toFixed(0)).join()})`)
  // Alone on a computer it is about 100, but tests may share theirs.
  expect(Math.max(...result.jumps, ...result.steps, result.last)).toBeLessThan(1500)
  // Some on the way may show, each only once and in their order, and then the last.
  expect(result.seen).toEqual(result.asked.filter((one) => result.seen.includes(one)))
  expect(result.seen.at(-1)).toBe(result.asked.at(-1))
  expect(result.time).toBe(1.5)
  expect(result.playing).toBe(false)
})

test('while the playhead is dragged the picture keeps up, and never goes back', async ({ page }) => {
  await openPreview(page, files, clip([cut('numbers', 0, 12)]))
  const result = await page.evaluate(async () => {
    const { preview, number, until } = globalThis as unknown as Tools
    await until(() => number() === 0)
    const drags: { rate: number; longest: number; end: number; wrong: number }[] = []
    // Forward and back over nearly all of it, and slowly over a small part. Seconds, and frames.
    for (const [seconds, from, to] of [[3, 10, 700], [3, 700, 10], [2, 300, 340], [2, 640, 600]] as const) {
      preview.seek(from)
      await until(() => number() === from)
      const asked: number[] = [from]
      const shown: { at: number; frame: number }[] = [{ at: performance.now(), frame: from }]
      const look = () => {
        const frame = number()
        if (frame !== null && frame !== shown.at(-1)!.frame) shown.push({ at: performance.now(), frame })
      }
      const start = performance.now()
      for (let share = 0; share < 1;) {
        share = Math.min(1, (performance.now() - start) / 1000 / seconds)
        const frame = Math.round(from + (to - from) * share)
        asked.push(frame)
        preview.seek(frame)
        await new Promise((resolve) => { requestAnimationFrame(resolve) })
        look()
      }
      const [count, stopped] = [shown.length - 1, performance.now()]
      await until(() => { look(); return number() === to })
      const end = performance.now() - stopped
      await new Promise((resolve) => { setTimeout(resolve, 300) })
      look()
      const direction = Math.sign(to - from)
      const wrong = shown.filter(({ frame }, i) => !asked.includes(frame)
        || (i > 0 && (frame - shown[i - 1]!.frame) * direction <= 0)).length + Number(number() !== to)
      const gaps = shown.slice(1).map(({ at }, i) => at - shown[i]!.at)
      drags.push({ rate: count / seconds, longest: Math.max(...gaps), end, wrong })
    }
    // A picture that is kept shows at once. The one that was looked up before must not replace it.
    preview.step(-1)
    await until(() => number() === 599)
    preview.seek(200)
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    preview.seek(600)
    const kept = number()
    const later = new Set<number | null>()
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => { setTimeout(resolve, 10) })
      later.add(number())
    }
    return { drags, kept, later: [...later] }
  })
  for (const { rate, longest, end } of result.drags)
    console.log(`drag: ${rate.toFixed(1)} pictures a second, longest wait ${longest.toFixed(0)} ms, the last ${end.toFixed(0)} ms after it stopped`)
  expect(result.drags.map(({ wrong }) => wrong)).toEqual([0, 0, 0, 0])
  // Alone on a computer it is more, but tests may share theirs.
  for (const { rate } of result.drags) expect(rate).toBeGreaterThan(2)
  expect(result).toMatchObject({ kept: 600, later: [600] })
})

test('a text that was just added can be shown at rest, but only while paused', async ({ page }) => {
  const added = (id: string, position: string) =>
    text(id, 'Skill issue', { position, animation: 'pop', range: { start: 2, end: 6 } })
  const project = clip([cut('numbers', 0, 8, [added('a', 'top-left'), added('b', 'top-right')])])
  await openPreview(page, files, project, { width: 960, height: 540 })
  const result = await page.evaluate(async () => {
    const { preview, number, until, canvas } = globalThis as unknown as Tools
    const pixels = new OffscreenCanvas(960, 540).getContext('2d', { willReadFrequently: true })!
    /** White above the number, on the left and on the right. */
    const texts = () => {
      pixels.drawImage(canvas, 0, 0)
      return [0, 480].map((x) => {
        const { data } = pixels.getImageData(x, 0, 480, 58)
        let count = 0
        for (let i = 0; i < data.length; i += 4) if (data[i]! > 200) count++
        return count > 200
      })
    }
    await until(() => number() === 0)
    preview.seek(120)
    await until(() => number() === 120)
    const seen: Record<string, boolean[]> = { start: texts() }
    preview.showAtRest('a')
    seen['one'] = texts()
    preview.showAtRest('all')
    seen['all'] = texts()
    preview.showAtRest('a')
    // From the moment it plays, it is drawn as it will be saved.
    preview.play()
    seen['play'] = texts()
    const { preparing } = preview.state
    await until(() => !preview.state.preparing)
    const during = preview.state
    preview.pause()
    preview.seek(120)
    await until(() => number() === 120)
    seen['paused'] = texts()
    preview.showAtRest(null)
    seen['none'] = texts()
    return { seen, preparing, during, after: preview.state }
  })
  expect(result.seen).toEqual({ start: [false, false], one: [true, false], all: [true, true],
    play: [false, false], paused: [true, false], none: [false, false] })
  expect(result).toMatchObject({ preparing: true, during: { playing: true, preparing: false },
    after: { playing: false, preparing: false } })
})

test('an edit shows at once, keeps the place, and never interrupts the sound', async ({ page }) => {
  const cuts = (effects: Effect[], finish: Effect[] = []) => clip([cut('numbers', 1, 5, effects), cut('numbers', 6, 9)], finish)
  await openPreview(page, files, cuts([]))
  const result = await page.evaluate(async ({ zooms, slows, volumes }) => {
    const { studio, preview, canvas, number, until, files: all, heard, audio } = globalThis as unknown as Tools
    const plans = (projects: Project[]) => projects.map((one) => studio.planClip(one, 'c'))
    const [zoomed, slowed, louder] = [plans(zooms), plans(slows), plans(volumes)]
    const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
    preview.seek(100)
    await until(() => number() === 160)
    const pixels = () => {
      const { width, height } = canvas
      return canvas.getContext('2d')!.getImageData(0, 0, width, height).data.join()
    }
    // A slider for the picture: every edit is on the canvas when `show` returns.
    let [longest, changes, before] = [0, 0, pixels()]
    for (const plan of zoomed) {
      const start = performance.now()
      preview.show(plan, all)
      longest = Math.max(longest, performance.now() - start)
      const after = pixels()
      if (after !== before) changes++
      before = after
      await pause(8)
    }
    // One that changes which frame is shown.
    for (const plan of slowed) { preview.show(plan, all); await pause(8) }
    const settled = await until(() => number() === slowed.at(-1)!.frameAt(100).sourceFrame)
    const place = preview.state.frame

    // While playing, there is a tone all the time.
    preview.play()
    await until(() => heard.some(({ peak }) => peak > 0.2))
    await pause(300)
    const from = audio.currentTime
    for (const plan of louder) { preview.show(plan, all); await pause(8) }
    await pause(400)
    const level = Math.max(...heard.slice(-20).map(({ peak }) => peak))
    for (const plan of zoomed) { preview.show(plan, all); await pause(8) }
    await pause(500)
    const quiet = heard.filter(({ at, peak }) => at > from && at < audio.currentTime && peak < 0.15).length
    const playing = preview.state.playing
    preview.pause()
    await until(() => number() === zoomed.at(-1)!.frameAt(preview.state.frame).sourceFrame)
    await pause(100)
    return { longest, changes, settled, place, quiet, level, playing, silent: heard.at(-1)!.peak, problems: preview.state.problems }
  }, {
    // The numbers stay readable, because the caption is in a corner.
    zooms: Array.from({ length: 40 }, (_, i) => cuts([small(`Take ${i}`)])),
    slows: Array.from({ length: 20 }, (_, i) => cuts([slow(0.9 - i * 0.02)])),
    volumes: Array.from({ length: 30 }, (_, i) => cuts([{ id: 'v', type: 'volume', amount: 1 - i * 0.01 }])),
  })
  console.log(`an edit takes at most ${result.longest.toFixed(1)} ms; a new speed shows after ${result.settled.toFixed(0)} ms`)
  expect(result).toMatchObject({ changes: 40, place: 100, quiet: 0, playing: true, silent: 0, problems: [] })
  // The last edit made it 0.71 times as loud.
  expect(result.level).toBeCloseTo(0.355, 1)
  expect(result.level).toBeLessThan(0.4)
  expect(result.longest).toBeLessThan(200)
  expect(result.settled).toBeLessThan(1500)
})

test('cuts can change while it plays, also to something shorter', async ({ page }) => {
  const before = clip([cut('numbers', 0, 8)])
  await openPreview(page, files, before)
  const result = await page.evaluate(async ({ longer, shorter }) => {
    const { studio, preview, number, until, files: all, heard } = globalThis as unknown as Tools
    const plan = studio.planClip(longer, 'c')
    const short = studio.planClip(shorter, 'c')
    preview.play()
    await until(() => preview.state.frame > 100)
    const from = heard.length
    preview.show(plan, all)
    // Its frame 200 is frame 500 of the recording.
    await until(() => preview.state.frame > 200 && (number() ?? 0) > 500)
    const off = Math.abs(number()! - plan.frameAt(preview.state.frame).sourceFrame)
    const quiet = heard.slice(from).filter(({ peak }) => peak < 0.15).length
    const { playing } = preview.state
    preview.show(short, all)
    await until(() => !preview.state.playing)
    await until(() => number() === short.frameAt(short.frameCount - 1).sourceFrame)
    return { off, quiet, playing, frame: preview.state.frame, last: short.frameCount - 1 }
  }, { longer: clip([cut('numbers', 5, 11)]), shorter: clip([cut('numbers', 1, 2.5)]) })
  expect(result).toMatchObject({ quiet: 0, playing: true, frame: result.last })
  expect(result.off).toBeLessThanOrEqual(3)
})

test('playing goes on after a jump, and stops on the frame that is shown', async ({ page }) => {
  const project = clip([cut('numbers', 0, 2), cut('numbers', 5, 11)])
  await openPreview(page, files, project)
  const result = await page.evaluate(async (given) => {
    const { studio, preview, number, until, heard, audio } = globalThis as unknown as Tools
    const plan = studio.planClip(given, 'c')
    const loud = () => heard.at(-1)!.peak > 0.2
    await until(() => number() === 0)
    preview.play()
    const start = await until(loud)
    await until(() => preview.state.frame > 20)
    preview.seek(240)
    const { playing } = preview.state
    await until(() => preview.state.frame > 240)
    const on = preview.state.frame
    // Several while it plays: it goes on from the last.
    for (const n of [10, 400, 30, 300]) preview.seek(n)
    await until(() => preview.state.frame > 300)
    const last = preview.state.frame
    await until(loud)
    preview.pause()
    const { frame } = preview.state
    await until(() => number() === plan.frameAt(frame).sourceFrame)
    await new Promise((resolve) => { setTimeout(resolve, 400) })
    const stayed = number() === plan.frameAt(frame).sourceFrame && preview.state.frame === frame
    return { start, playing, on, last, stayed, silent: !loud(), audio: audio.state }
  }, project)
  console.log(`sound starts ${result.start.toFixed(0)} ms after play`)
  expect(result).toMatchObject({ playing: true, stayed: true, silent: true, audio: 'running' })
  expect(result.on).toBeLessThan(270)
  expect(result.last).toBeLessThan(330)
  expect(result.start).toBeLessThan(1000)
})

test('a slow computer skips pictures and says so, and the sound goes on', async ({ page }) => {
  await openPreview(page, files, clip([cut('numbers', 0, 11), cut('numbers', 0, 11), cut('numbers', 0, 11)]))
  const result = await page.evaluate(async () => {
    const { preview, until, heard } = globalThis as unknown as Tools
    let busy = true
    const work = () => {
      if (!busy) return
      const end = performance.now() + 70
      while (performance.now() < end);
      requestAnimationFrame(work)
    }
    preview.play()
    // Other programs may keep the computer busy as well.
    await until(() => preview.state.frame > 30)
    await until(() => !preview.state.skipping, 10_000)
    requestAnimationFrame(work)
    const [from, start] = [preview.state.time, performance.now()]
    await until(() => preview.state.skipping)
    await until(() => preview.state.time - from > 3, 10_000)
    const slower = (performance.now() - start) / 1000 - (preview.state.time - from)
    const [first, last] = [heard.findIndex(({ peak }) => peak > 0.2), heard.length]
    busy = false
    await until(() => !preview.state.skipping, 15_000)
    const quiet = heard.slice(first, last).filter(({ peak }) => peak < 0.2).length
    preview.pause()
    return { slower, quiet, after: preview.state }
  })
  expect(Math.abs(result.slower)).toBeLessThan(0.15)
  expect(result.quiet).toBe(0)
  expect(result.after).toMatchObject({ playing: false, skipping: false })
})

test('slow decoding skips pictures too, and those that are shown are right', async ({ page }) => {
  const project = clip([cut('numbers', 0, 8)])
  await openPreview(page, files, project)
  const result = await page.evaluate(async (given) => {
    const { studio, preview, files: all, until, number } = globalThis as unknown as Tools
    const recording = all.recordings.get('numbers')!
    const held = recording.heldFrames.bind(recording)
    const slowed = { hasAudio: true, canPlaySound: true, sound: recording.sound.bind(recording),
      async *heldFrames(numbers: Iterable<number>, signal?: AbortSignal) {
        for await (const sample of held(numbers, signal)) {
          await new Promise((resolve) => { setTimeout(resolve, 45) })
          yield sample
        }
      } }
    const plan = studio.planClip(given, 'c')
    preview.show(plan, { ...all, recordings: new Map([['numbers', slowed]]) })
    const shown = new Set<number>()
    let worst = 0
    preview.play()
    await until(() => preview.state.frame > 5)
    let before = number()
    await until(() => {
      const now = number()
      if (now !== null && now !== before) {
        shown.add(now)
        worst = Math.max(worst, Math.abs(plan.frameAt(preview.state.frame).sourceFrame - now))
        before = now
      }
      return preview.state.time > 5
    }, 10_000)
    const { skipping } = preview.state
    preview.pause()
    await until(() => number() === plan.frameAt(preview.state.frame).sourceFrame)
    return { shown: shown.size, worst, skipping }
  }, project)
  console.log(`slow decoding: ${result.shown} pictures in 5 s, at most ${result.worst} frames behind`)
  expect(result.skipping).toBe(true)
  expect(result.shown).toBeGreaterThan(20)
  expect(result.worst).toBeLessThanOrEqual(3)
})

test('it stops at the end, starts again from there, and gives everything back', async ({ page }) => {
  const project = clip([cut('numbers', 0, 0.8), cut('numbers', 3, 3.05), cut('numbers', 4, 4.7)],
    [{ id: 'l', type: 'logo', mediaId: 'logo', size: 0.1, position: 'bottom-right' }])
  await openPreview(page, files, project)
  const result = await page.evaluate(async (given) => {
    const { studio, preview, until, number, open, audio, files: all, states } = globalThis as unknown as Tools
    const plan = studio.planClip(given, 'c')
    const last = plan.frameAt(plan.frameCount - 1).sourceFrame
    await until(() => number() === 0)
    preview.play()
    await until(() => preview.state.frame > 10)
    await until(() => !preview.state.playing)
    await until(() => number() === last)
    const end = preview.state
    preview.play()
    await until(() => preview.state.frame > 2 && preview.state.frame < 30)
    const during = { ...open }
    preview.close()
    const count = states.length
    preview.play()
    preview.seek(3)
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    // Still the caller's.
    await all.recordings.get('numbers')!.frame(1).then((sample) => sample!.close())
    return { end, frames: plan.frameCount, during, after: { ...open }, audio: audio.state, more: states.length - count }
  }, project)
  expect(result.end).toMatchObject({ frame: result.frames - 1, playing: false, problems: [] })
  expect(result.during.pictures).toBeGreaterThan(0)
  expect(result).toMatchObject({ after: { pictures: 0, frames: 0 }, audio: 'running', more: 0 })
})

test('problems are named, and what can be played still is', async ({ page }) => {
  const logo: Effect = { id: 'l', type: 'logo', mediaId: 'logo', size: 0.1, position: 'bottom-right' }
  const music: Effect = { id: 'm', type: 'music', mediaId: 'music', volume: 0.5 }
  const project = clip([cut('numbers', 0, 3)], [logo, music, { id: 'd', type: 'denoise', mode: 'gentle' }])
  await openPreview(page, files, project)
  const result = await page.evaluate(async (given) => {
    const { studio, preview, files: all, until, number } = globalThis as unknown as Tools
    const plan = studio.planClip(given, 'c')
    const none = new Map<string, never>()
    await until(() => number() === 0)
    const fine = preview.state
    preview.show(plan, { ...all, music: none })
    await until(() => preview.state.problems.length > 0)
    const silent = preview.state.problems
    preview.play()
    await until(() => preview.state.frame > 10)
    preview.pause()
    preview.show(plan, { ...all, logos: none })
    await until(() => preview.state.problems.some(({ type }) => type === 'logo'))
    const plain = preview.state.problems
    // It goes on, wherever it starts from.
    preview.play()
    const from = preview.state.frame
    await until(() => preview.state.frame > from + 20)
    const on = preview.state
    preview.show(plan, { ...all, recordings: none })
    preview.seek(100)
    preview.play()
    await until(() => preview.state.problems.some(({ type }) => type === 'recording'))
    const closed = preview.state
    preview.show(plan, all)
    await until(() => number() === 100)
    await new Promise((resolve) => { setTimeout(resolve, 300) })
    return { fine, silent, plain, on, closed, again: preview.state }
  }, project)
  expect(result.fine).toMatchObject({ problems: [], skipsDenoise: true })
  expect(result.silent).toEqual([{ type: 'sound', mediaId: 'music' }])
  expect(result.plain).toEqual([{ type: 'logo', mediaId: 'logo' }])
  expect(result.on).toMatchObject({ playing: true, problems: [{ type: 'logo', mediaId: 'logo' }] })
  expect(result.closed.problems).toContainEqual({ type: 'recording', mediaId: 'numbers' })
  expect(result.closed.playing).toBe(false)
  expect(result.again.problems).toEqual([])
})

test('after looking elsewhere and coming back, it plays without standing still', async ({ page }) => {
  const project = clip([cut('numbers', 0, 5), cut('numbers', 6, 10)])
  await openPreview(page, files, project)
  const result = await page.evaluate(async (given) => {
    const { studio, preview, number, until, states } = globalThis as unknown as Tools
    const plan = studio.planClip(given, 'c')
    const shows = (n: number) => () => number() === plan.frameAt(n).sourceFrame
    const jump = async (n: number) => { preview.seek(n); await until(shows(n)) }
    const back = async (from: number, to: number) => { await jump(from); await jump(to); await jump(from) }
    const ways: [string, () => Promise<unknown>][] = [
      ['near', () => back(20, 150)], ['far', () => back(20, 400)],
      ['last of a cut', () => back(299, 500)], ['just before a cut', () => back(296, 40)],
      ['first of a cut', () => back(300, 60)],
      ['steps', async () => {
        await jump(100)
        for (const by of [-1, -1, -1, -1, 1, 1]) {
          const to = preview.state.frame + by
          preview.step(by)
          await until(shows(to))
        }
      }],
      ['dragged', async () => {
        await jump(200)
        for (const n of [203, 209, 220, 260, 330, 390, 330, 260, 220, 209, 203]) {
          preview.seek(n)
          await new Promise((resolve) => { setTimeout(resolve, 16) })
        }
        await jump(200)
      }],
    ]
    const found: { way: string; longest: number; off: number; prepared: boolean; ready: number }[] = []
    for (const [way, look] of ways) {
      await look()
      const from = preview.state.frame
      const count = states.length
      const pressed = performance.now()
      preview.play()
      await until(() => !preview.state.preparing)
      const ready = performance.now() - pressed
      let [at, shown, longest, off] = [performance.now(), number(), 0, 0]
      while (preview.state.frame < from + 50) {
        await new Promise((resolve) => { requestAnimationFrame(resolve) })
        const now = number()
        const planned = plan.frameAt(preview.state.frame).sourceFrame
        // Across a cut the numbers jump.
        if (now !== null && Math.abs(planned - now) < 60) off = Math.max(off, Math.abs(planned - now))
        if (now !== shown) at = performance.now()
        shown = now
        longest = Math.max(longest, performance.now() - at)
      }
      preview.pause()
      found.push({ way, longest, off, ready, prepared: states.slice(count).some(({ preparing }) => preparing) })
    }
    return found
  }, project)
  for (const { way, longest, off, ready } of result)
    console.log(`${way}: plays after ${ready.toFixed(0)} ms, then the longest stand is ${longest.toFixed(0)} ms, ${off} frames off`)
  for (const { way, longest, prepared } of result) {
    // Alone on a computer it is about 80, mostly until the first sound comes out, but tests may share theirs.
    expect.soft(longest, way).toBeLessThan(150)
    expect.soft(prepared, way).toBe(true)
  }
})

test('an edit just after play is heard, whenever it comes', async ({ page }) => {
  const [loud, quiet] = [clip([cut('numbers', 0, 6)]), clip([cut('numbers', 5, 11, [{ id: 'v', type: 'volume', amount: 0.3 }])])]
  await openPreview(page, files, loud)
  const levels = await page.evaluate(async ({ before, after }) => {
    const { studio, preview, number, until, files: all, heard } = globalThis as unknown as Tools
    const [old, edited] = [studio.planClip(before, 'c'), studio.planClip(after, 'c')]
    const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
    // A file that takes long to find its place in, as on a slow disk.
    const recording = all.recordings.get('numbers')!
    const held = recording.heldFrames.bind(recording)
    recording.heldFrames = async function* (numbers, signal) {
      await pause(400)
      yield* held(numbers, signal)
    }
    const found: number[] = []
    for (const delay of [0, 2, 5, 10, 20, 40, 80]) {
      preview.pause()
      preview.show(old, all)
      preview.seek(30)
      await until(() => number() === 30)
      await pause(100)
      preview.play()
      if (delay) await pause(delay)
      preview.show(edited, all)
      await until(() => !preview.state.preparing && preview.state.frame > 60)
      found.push(Math.max(...heard.slice(-20).map(({ peak }) => peak)))
    }
    return found
  }, { before: loud, after: quiet })
  console.log(`heard after an edit: ${levels.map((level) => level.toFixed(2)).join()}`)
  for (const level of levels) expect(level).toBeLessThan(0.2)
})

test('a cut without its recording stops it only there, and is forgotten once removed', async ({ page }) => {
  const [first, missing] = [cut('numbers', 0, 2.5), cut('other', 1, 2)]
  const project = clip([first, missing])
  await openPreview(page, files, project)
  const result = await page.evaluate(async ({ whole, shorter }) => {
    const { studio, preview, number, until, files: all } = globalThis as unknown as Tools
    const plan = studio.planClip(whole, 'c')
    const some = { ...all, recordings: new Map([['numbers', all.recordings.get('numbers')!]]) }
    preview.show(plan, some)
    await until(() => number() === 0)
    const ends: number[] = []
    for (const from of [0, 130, 149]) {
      preview.seek(from)
      await until(() => number() === from)
      preview.play()
      await until(() => !preview.state.playing)
      ends.push(preview.state.frame)
    }
    const { problems } = preview.state
    preview.show(studio.planClip(shorter, 'c'), some)
    return { ends, problems, after: preview.state.problems }
  }, { whole: project, shorter: clip([first]) })
  for (const end of result.ends) expect(end).toBeGreaterThanOrEqual(149)
  expect(result.problems).toContainEqual({ type: 'recording', mediaId: 'other' })
  expect(result.after).toEqual([])
})

for (const playing of [false, true]) {
  test(`a recording that can't be read any more is named, ${playing ? 'playing' : 'paused'}`, async ({ page }) => {
    await openPreview(page, files, clip([cut('numbers', 0, 11)]))
    const result = await page.evaluate(async (play) => {
      const { preview, number, until, files: all, states } = globalThis as unknown as Tools
      await until(() => number() === 0)
      if (play) {
        preview.play()
        await until(() => preview.state.frame > 30)
      }
      const recording = all.recordings.get('numbers')!
      const held = recording.heldFrames.bind(recording)
      let reads = 0
      recording.heldFrames = async function* () {
        reads++
        throw new DOMException('it was moved', 'NotReadableError')
      }
      // What is being read already still works, so it has to look somewhere else.
      preview.seek(400)
      const named = await until(() => preview.state.problems.length > 0, 10_000)
      const { problems, playing: still } = preview.state
      const tried = reads
      // Twice no answer isn't yet a problem.
      let failures = 2
      states.length = 0
      recording.heldFrames = async function* (numbers, signal) {
        if (failures-- > 0) throw new DOMException('not now', 'NotReadableError')
        yield* held(numbers, signal)
      }
      preview.seek(200)
      await until(() => number() === 200, 10_000)
      if (play) {
        preview.play()
        await until(() => preview.state.frame > 230 && (number() ?? 0) > 225)
      }
      return { named, problems, still, tried, after: preview.state.problems }
    }, playing)
    console.log(`named after ${result.named.toFixed(0)} ms and ${result.tried} tries`)
    expect(result).toMatchObject({ problems: [{ type: 'recording', mediaId: 'numbers' }], still: false, after: [] })
    expect(result.tried).toBeLessThanOrEqual(6)
  })
}

test('reading that fails twice and then works is no problem, also while it plays', async ({ page }) => {
  await openPreview(page, files, clip([cut('numbers', 0, 5), cut('flash', 0, 5), cut('numbers', 6, 11)]))
  const result = await page.evaluate(async () => {
    const { preview, number, until, files: all, states } = globalThis as unknown as Tools
    await until(() => number() === 0)
    const recording = all.recordings.get('numbers')!
    const held = recording.heldFrames.bind(recording)
    let failures = 2
    recording.heldFrames = async function* (numbers, signal) {
      if (failures-- > 0) throw new DOMException('not now', 'NotReadableError')
      yield* held(numbers, signal)
    }
    states.length = 0
    preview.seek(20)
    await until(() => number() === 20, 10_000)
    preview.play()
    await until(() => preview.state.frame > 40)
    preview.seek(560)
    failures = 2
    await until(() => (number() ?? 0) > 380, 10_000)
    return { named: states.filter(({ problems }) => problems.length).length, failures, playing: preview.state.playing }
  })
  expect(result).toMatchObject({ named: 0, playing: true })
  expect(result.failures).toBeLessThan(0)
})

for (const where of ['at the start', 'on the way']) {
  test(`a file that never answers is named, ${where}`, async ({ page }) => {
    const project = clip([cut('numbers', 0, where === 'on the way' ? 3 : 0.2), cut('other', 0, 20)])
    await openPreview(page, files, project)
    const result = await page.evaluate(async (given) => {
      const { studio, preview, number, until, files: all } = globalThis as unknown as Tools
      await until(() => number() === 0)
      const other = Object.create(all.recordings.get('other')!, {
        heldFrames: { value: async function* () { await new Promise(() => {}) } },
        hasAudio: { value: false }, sound: { value: (start: number, end: number) => new OfflineAudioContext(2,
          Math.round((end - start) * 48_000), 48_000).startRendering() },
      }) as typeof all.recordings extends Map<string, infer R> ? R : never
      preview.show(studio.planClip(given, 'c'), { ...all, recordings: new Map([...all.recordings, ['other', other]]) })
      await until(() => number() === 0)
      preview.play()
      const took = await until(() => preview.state.problems.length > 0, 14_000)
      return { took, state: preview.state }
    }, project)
    console.log(`named after ${result.took.toFixed(0)} ms, at frame ${result.state.frame}`)
    expect(result.state).toMatchObject({ playing: false, problems: [{ type: 'recording', mediaId: 'other' }] })
    expect(result.took).toBeLessThan(12_000)
  })
}

for (const which of ['music', 'recording']) {
  test(`sound that never answers is named, and playing goes on without it: ${which}`, async ({ page }) => {
    const project = clip([cut('numbers', 0, 11)], [{ id: 'm', type: 'music', mediaId: 'music', volume: 0.5 }])
    await openPreview(page, files, project)
    const result = await page.evaluate(async ({ given, hangs }) => {
      const { studio, preview, until, files: all, heard } = globalThis as unknown as Tools
      let silent = true
      const never = new Promise<never>(() => {})
      const music = all.music.get('music')!
      const numbers = all.recordings.get('numbers')!
      const sound = numbers.sound.bind(numbers)
      if (hangs === 'recording') numbers.sound = (start, end) => silent ? never : sound(start, end)
      preview.show(studio.planClip(given, 'c'), { ...all, music: new Map([['music',
        (start: number, end: number) => silent && hangs === 'music' ? never : music(start, end)]]) })
      preview.play()
      const took = await until(() => preview.state.time > 0.5, 9000)
      const { problems } = preview.state
      // It must not wait again for each piece of the sound.
      const [start, from] = [performance.now(), preview.state.time]
      await until(() => preview.state.time > 6.5, 20_000)
      const lost = (performance.now() - start) / 1000 - (preview.state.time - from)
      const peak = Math.max(...heard.slice(-200).map((one) => one.peak))
      silent = false
      preview.pause()
      preview.seek(0)
      preview.play()
      await until(() => preview.state.time > 0.5)
      return { took, problems, lost, peak, after: preview.state.problems }
    }, { given: project, hangs: which })
    console.log(`plays after ${result.took.toFixed(0)} ms, then ${result.lost.toFixed(2)} s lost`)
    const mediaId = which === 'music' ? 'music' : 'numbers'
    expect(result.problems).toEqual([{ type: 'sound', mediaId }])
    expect(result.lost).toBeLessThan(0.3)
    expect(result.peak).toBeGreaterThan(0.02)
    expect(result.after).toEqual([])
  })
}

test('an edit can say where the clip goes on, without a gap in the sound', async ({ page }) => {
  const [first, second] = [cut('numbers', 0, 3), cut('numbers', 4, 11)]
  const project = clip([first, second])
  // The first cut loses a second at its end, so everything after it comes 60 frames sooner.
  const shorter = clip([{ ...first, end: 2 }, second])
  await openPreview(page, files, project)
  const result = await page.evaluate(async ({ before, after }) => {
    const { studio, preview, number, until, files: all, heard } = globalThis as unknown as Tools
    const [old, edited] = [studio.planClip(before, 'c'), studio.planClip(after, 'c')]
    preview.show(old, all)
    preview.seek(200)
    await until(() => number() === 260)
    preview.show(edited, all, 140)
    const paused = preview.state.frame
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    const still = number()

    preview.show(old, all, 200)
    preview.play()
    await until(() => preview.state.frame > 230 && !preview.state.preparing)
    const [from, start] = [preview.state.frame, performance.now()]
    const mark = heard.length
    const jumps: number[] = []
    let expected = from
    for (let i = 0; i < 6; i++) {
      const by = i % 2 ? 60 : -60
      const frame = preview.state.frame + by
      preview.show(i % 2 ? old : edited, all, frame)
      expected += by
      jumps.push(preview.state.frame - frame)
      const { frame: now } = preview.state
      await until(() => preview.state.frame !== now)
      jumps.push(preview.state.frame - now)
      await new Promise((resolve) => { setTimeout(resolve, 350) })
    }
    const drift = preview.state.frame - expected - (performance.now() - start) * 0.06
    await until(() => Math.abs((number() ?? 0) - (preview.state.frame + 60)) <= 2)
    const quiet = heard.slice(mark).filter(({ peak }) => peak < 0.2).length
    return { paused, still, jumps, drift, quiet, playing: preview.state.playing }
  }, { before: project, after: shorter })
  console.log(`after each edit it moved by ${result.jumps.join()} frames; ${result.drift.toFixed(1)} frames off in the end`)
  expect(result).toMatchObject({ paused: 140, still: 260, quiet: 0, playing: true })
  for (const jump of result.jumps) expect(Math.abs(jump)).toBeLessThanOrEqual(6)
  expect(Math.abs(result.drift)).toBeLessThan(4)
})
