/**
 * The whole way, as a person goes it: open a recording, mark cuts by what is on screen, export the
 * zip, unpack it next to the recording, run the command from its READ-ME, and look at the video.
 *
 * What should be in the video comes from the numbers seen on screen while marking, never from
 * the app's own times. `JOURNEYS=long npm run test:browser -- journey-film` tries every kind of
 * recording and more names.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { measureTone, numbersIn, run, soundIn } from '../media.ts'
import { ROOT } from '../reference/command-line.ts'
import { clock, cuts, expectSaved, openRecording, press } from './editor.ts'
import { expect, numberIn, test } from './fixtures.ts'

const LONG = process.env['JOURNEYS'] === 'long'
const RATES = { 60: '60', 59.94: '60000/1001', 30: '30', 29.97: '30000/1001' }
type Rate = keyof typeof RATES
type Sound = 'sound' | 'no sound' | 'late sound'

// One at a time: each makes a video, which takes the whole machine.
test.describe.configure({ mode: 'default', timeout: LONG ? 300_000 : 60_000 })

let folder: string
test.beforeAll(() => { folder = mkdtempSync(join(tmpdir(), 'studio-journey-')) })
test.afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** A beep starts every half second, each with its own pitch, so none is taken for another. */
const BEEP = { every: 0.5, length: 0.06, level: 0.5 }
const pitchOf = (beep: number) => 500 + 100 * beep

/** A small recording whose frames show their numbers. Late sound starts 0.7 s after the picture. */
function record(path: string, seconds: number, rate: Rate, sound: Sound) {
  const late = sound === 'late sound' ? 0.7 : 0
  const digits = 'if(between(X,2,13)*(between(Y,1,3)+between(Y,5,7)),'
    + '255*mod(floor(N/pow(2,X-2))+gte(Y,5),2),0)'
  const at = `(t+${late})`
  const beeps = `if(lt(mod(${at},${BEEP.every}),${BEEP.length}),`
    + `${BEEP.level}*sin(2*PI*(500+100*floor(${at}/${BEEP.every}))*${at}),0)`
  run('timeout', ['60', 'ffmpeg', '-v', 'error', '-y',
    ...['-f', 'lavfi', '-i', `color=black:s=16x9:r=${RATES[rate]}:d=${seconds},format=gray,geq=lum='${digits}'`],
    ...sound === 'no sound' ? [] : ['-itsoffset', `${late}`,
      '-f', 'lavfi', '-i', `aevalsrc='${beeps}|${beeps}':s=48000:c=stereo:d=${seconds - late}`],
    ...['-vf', 'scale=320:180:flags=neighbor,format=yuv420p'],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-c:a', 'aac', '-b:a', '192k'],
    path])
}

/** The number a person sees, once the picture has settled. */
async function seen(page: Page): Promise<number> {
  await page.waitForFunction(() => !document.querySelector('video')!.seeking)
  const covered = await page.locator('.still').isVisible()
  return numberIn(page, covered ? '.still' : 'video')
}

/** Types a time close to a frame, then steps with the arrows until it is on screen. */
async function goTo(page: Page, frame: number, rate: Rate) {
  const near = Math.max(0, frame - 2) / rate
  const minutes = Math.floor(near / 60)
  await clock(page).click()
  await page.keyboard.type(`${minutes}:${(near % 60).toFixed(2).padStart(5, '0')}`)
  await press(page, 'Enter')
  for (let tries = 0; tries < 8; tries++) {
    const now = await expect.poll(() => seen(page).catch(() => -1)).not.toBe(-1).then(() => seen(page))
    if (now === frame) return
    await press(page, now < frame ? 'ArrowRight' : 'ArrowLeft')
  }
  // The clock may be ahead of the picture for a moment.
  await expect.poll(() => seen(page)).toBe(frame)
}

type Cut = [from: number, to: number]
/** Marks what a person sees: the frame shown at I is the first, the one shown at O is not in it. */
async function mark(page: Page, [from, to]: Cut, rate: Rate) {
  const before = await cuts(page).count()
  await goTo(page, from, rate)
  await press(page, 'i')
  await goTo(page, to, rate)
  await press(page, 'o')
  await expect(cuts(page)).toHaveCount(before + 1)
}

async function scriptOf(page: Page): Promise<string> {
  await page.getByRole('tab', { name: 'Script' }).click()
  const text = await page.getByRole('region', { name: 'Script' }).innerText()
  await page.getByRole('tab', { name: 'Cut', exact: true }).or(page.getByRole('tab').first()).first().click()
  return text
}

/** Other browsers have no picker for saving, so the zip is a download. Chrome's can't be driven. */
async function exportZip(page: Page, into: string): Promise<string> {
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await press(page, 'Control+s')
  const download = page.waitForEvent('download')
  await press(page, 'Enter')
  const file = await download
  const path = join(into, file.suggestedFilename())
  await file.saveAs(path)
  return path
}

/** Unpacks the zip where the recording is and runs what READ-ME.md says, letter for letter. */
function film(zip: string, place: string): string[] {
  run('unzip', ['-q', '-o', zip, '-d', place])
  const commands = readFileSync(join(place, 'READ-ME.md'), 'utf8').split('\n')
    .filter((line) => line.includes('make-video.sh'))
  const env = { ...process.env, CLIPSCRIPT_EXTENSIONS: join(folder, 'no-extensions') }
  return commands.map((command) => {
    const real = command.trim().replace('/path/to/clipscript', ROOT)
    execFileSync('timeout', ['200', 'bash', '-c', real], { cwd: place, env, stdio: 'pipe' })
    return join(place, real.split(' ').at(-1)!)
  })
}

const framesOf = (list: readonly Cut[]) =>
  list.flatMap(([from, to]) => Array.from({ length: to - from }, (_, i) => from + i))

/** 30000/1001 as a number. */
function fraction(text: string): number {
  const [top, bottom = 1] = text.split('/').map(Number)
  return top! / bottom
}

/** The video has exactly these frames, and every beep that belongs to them is heard with them. */
function expectVideo(video: string, list: readonly Cut[], rate: Rate, sound: Sound) {
  expect(numbersIn(video, '320:180:0:0')).toEqual(framesOf(list))
  const fps = fraction(RATES[rate])
  // An MKV keeps its rate a little rounded, which is 0.1 ms off after a minute.
  const facts = run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries',
    'stream=r_frame_rate', '-of', 'csv=p=0', video]).toString().trim()
  expect(Math.abs(fraction(facts) / fps - 1)).toBeLessThan(1e-6)
  if (sound === 'no sound') return

  const { left } = soundIn(video)
  let checked = 0
  let begins = 0
  const late: number[] = []
  for (const [from, to] of list) {
    const [start, end] = [from / fps, to / fps]
    for (let beep = Math.ceil((start + 0.08) / BEEP.every); beep * BEEP.every + 0.08 < end; beep++) {
      const at = begins / fps + beep * BEEP.every - start
      const silent = sound === 'late sound' && beep * BEEP.every < 0.7
      const part = (a: number, b: number) =>
        left.subarray(Math.round((at + a) * 48_000), Math.round((at + b) * 48_000))
      const { level } = measureTone(part(0.01, 0.05), pitchOf(beep))
      if (silent) expect(level).toBeLessThan(0.02)
      else {
        expect(level, `beep ${beep} at ${at} s`).toBeGreaterThan(0.35)
        const heard = part(-0.05, 0.05).findIndex((one) => Math.abs(one) > 0.15)
        late.push(heard / 48 - 50)
        checked++
      }
    }
    begins += to - from
  }
  expect(checked).toBeGreaterThan(2)
  // In milliseconds. A frame lasts 17 ms at 60 fps.
  expect(Math.max(...late.map(Math.abs)), `beeps off by ${late.map((one) => one.toFixed(1))} ms`)
    .toBeLessThan(10)
}

const KINDS: [ending: string, rate: Rate, sound: Sound][] = LONG
  ? ['mkv', 'mp4'].flatMap((ending) => ([60, 59.94, 30, 29.97] as const).flatMap((rate) =>
    (['sound', 'no sound', 'late sound'] as const).map((sound) =>
      [ending, rate, sound] as [string, Rate, Sound])))
  : [['mkv', 60, 'sound'], ['mp4', 59.94, 'late sound'], ['mkv', 29.97, 'late sound'],
    ['mp4', 30, 'no sound']]

for (const [ending, rate, sound] of KINDS) {
  test(`the video has the marked frames: ${ending}, ${rate} fps, ${sound}`, async ({ page }) => {
    const place = mkdtempSync(join(folder, 'film-'))
    const recording = join(place, `match.${ending}`)
    record(recording, 16, rate, sound)
    await openRecording(page, recording)
    const at = (seconds: number, more = 0) => Math.round(seconds * rate) + more
    const [a, b, c, d]: Cut[] = [
      [at(9), at(11, 7)], [0, at(2, 1)], [at(4, 5), at(5, 11)], [at(9.5), at(10.2)]]
    for (const cut of [a!, b!, c!, d!]) await mark(page, cut, rate)

    // Order: b, a, d, c. The last cut goes up, then the first goes down.
    await press(page, 'Alt+ArrowUp')
    await cuts(page).nth(0).getByRole('button').first().click()
    await page.getByRole('button', { name: 'Move cut 1 later' }).click()
    // Trim: a starts later, with a key; d ends sooner, with its button.
    a![0] += 13
    await goTo(page, a![0], rate)
    await press(page, '[')
    await cuts(page).nth(2).getByRole('button').first().click()
    d![1] -= 9
    await goTo(page, d![1], rate)
    await page.getByRole('button', { name: /^Use now/ }).nth(1).click()
    await expectSaved(page)

    const [video] = film(await exportZip(page, place), place)
    expectVideo(video!, [b!, a!, d!, c!], rate, sound)
  })
}

test('the script is the same after undo and redo, a reload, and an import elsewhere',
  async ({ page, browser }) => {
    const recording = join(folder, 'match.mkv')
    record(recording, 8, 59.94, 'sound')
    await openRecording(page, recording)
    await mark(page, [61, 127], 59.94)
    await mark(page, [200, 263], 59.94)
    await mark(page, [5, 44], 59.94)
    await press(page, 'Alt+ArrowUp', 'ArrowUp', 'Shift+ArrowRight', '[')
    await press(page, 'ArrowDown', 'ArrowDown', 'Delete')
    await press(page, 'Control+z')
    const script = await scriptOf(page)
    expect(script.match(/\(cut/g)).toHaveLength(3)

    const undo = page.getByRole('button', { name: 'Undo', exact: true }).first()
    let steps = 0
    for (; await undo.isEnabled(); steps++) await press(page, 'Control+z')
    expect(steps).toBeGreaterThan(4)
    await expect(cuts(page)).toHaveCount(0)
    while (steps-- > 0) await press(page, 'Control+Shift+z')
    expect(await scriptOf(page)).toBe(script)

    await expectSaved(page)
    await page.reload()
    await page.getByTestId('file').setInputFiles(recording)
    await expect(cuts(page)).toHaveCount(3)
    expect(await scriptOf(page)).toBe(script)

    const zip = await exportZip(page, folder)
    await elsewhere(browser, async (other) => {
      await other.goto(page.url().replace(/#.*/, ''))
      await other.getByTestId('file').setInputFiles(zip)
      await other.getByRole('button', { name: 'Import', exact: true }).click()
      await expect(other.getByText('Your 3 cuts are safe.')).toBeVisible()
      await other.getByTestId('file').setInputFiles(recording)
      await expect(cuts(other)).toHaveCount(3)
      expect(await scriptOf(other)).toBe(script)
    })
  })

/** A browser that has never seen the page, like another computer. */
async function elsewhere(browser: Browser, work: (page: Page) => Promise<void>) {
  const context = await browser.newContext()
  try { await work(await context.newPage()) } finally { await context.close() }
}

const NAMES = LONG
  ? ['my match (1) [final].mkv', `it's "the" goal; $(x) & 100%.mp4`, 'Τραγούδι του αγώνα.mkv',
    '⚽🔥 γκολ.mkv', `${'long '.repeat(49)}.mkv`, '-first.mkv', '.match.mkv', '#1 {a}.mkv']
  : [`it's "the" ⚽ γκολ; $(x) & [100%].mkv`, `${'μακρύ '.repeat(20)}.mkv`]
for (const name of NAMES) {
  test(`a recording called ${name.slice(0, 40)}`, async ({ page }) => {
    const place = join(mkdtempSync(join(folder, 'names-')), 'my "folder"; it\'s [new] ⚽')
    mkdirSync(place)
    // ffmpeg would read some of these names as something else.
    record(join(folder, 'plain.mkv'), 4, 60, 'sound')
    renameSync(join(folder, 'plain.mkv'), join(place, name))
    await openRecording(page, join(place, name))
    // The clip gets an awkward name as well.
    await page.getByRole('button', { name: /^Clip: / }).click()
    await page.getByRole('menuitem', { name: 'Rename this clip' }).click()
    await page.getByLabel('Name', { exact: true }).fill(`${name.slice(0, 90)} / $HOME`)
    await press(page, 'Enter')
    const list: Cut[] = [[31, 170], [2, 40]]
    for (const cut of list) await mark(page, cut, 60)
    const [video] = film(await exportZip(page, place), place)
    expectVideo(video!, list, 60, 'sound')
  })
}

test('the whole way with only the keyboard, and the focus always shows', async ({ page }) => {
  const place = mkdtempSync(join(folder, 'keys-'))
  const recording = join(place, 'match.mkv')
  record(recording, 8, 60, 'sound')
  await page.addInitScript(() => Object.assign(window,
    { showOpenFilePicker: undefined, showSaveFilePicker: undefined }))
  await page.goto('./')

  /** Tab until something with this name has the focus. */
  const tabTo = async (name: RegExp) => {
    for (let i = 0; i < 60; i++) {
      await press(page, 'Tab')
      const now = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement
        const { outlineStyle, outlineWidth } = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        const labels = (element as HTMLInputElement).labels
        return {
          name: element.getAttribute('aria-label') ?? (labels?.[0] ?? element).textContent ?? '',
          nowhere: element === document.body,
          visible: element.matches(':focus-visible') && outlineStyle !== 'none'
            && parseFloat(outlineWidth) >= 2 && box.width > 0 && box.right > 0
            && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight,
        }
      })
      if (now.nowhere) continue
      expect(now.visible, `the focus on "${now.name}" can be seen`).toBe(true)
      if (name.test(now.name.trim())) return
    }
    throw new Error(`Tab never reached ${name}`)
  }

  await tabTo(/^Open a recording/)
  const choosing = page.waitForEvent('filechooser')
  // Playwright needs a moment before it can catch the browser's own window.
  await page.waitForTimeout(200)
  await press(page, 'Enter')
  await (await choosing).setFiles(recording)
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()

  const SECOND = 'Shift+ArrowRight'
  const list: Cut[] = []
  const markHere = async (...moves: string[]) => {
    await press(page, 'i')
    const from = await seen(page)
    await press(page, ...moves)
    await page.waitForTimeout(150)
    const to = await seen(page)
    await press(page, 'o')
    list.push([from, to])
    await expect(cuts(page)).toHaveCount(list.length)
  }
  await press(page, SECOND)
  await page.waitForTimeout(150)
  await markHere(SECOND, SECOND, 'ArrowRight')
  await tabTo(/^Recording time/)
  await page.keyboard.type('5.5')
  await press(page, 'Enter')
  await page.waitForTimeout(150)
  await markHere(SECOND, 'ArrowLeft')
  await press(page, 'Alt+ArrowUp')
  list.reverse()

  // The buttons do the same as the shortcuts.
  await tabTo(/^Start cut/)
  await press(page, 'Enter')
  const third = await seen(page)
  await press(page, SECOND)
  await page.waitForTimeout(150)
  const end = await seen(page)
  await tabTo(/^End cut/)
  await press(page, ' ')
  await expect(cuts(page)).toHaveCount(3)
  list.push([third, end])
  await tabTo(/^Move cut 3 earlier/)
  await press(page, 'Enter')
  list.splice(1, 0, list.pop()!)

  await tabTo(/^Export zip/)
  await press(page, 'Enter')
  await tabTo(/^Include match.mkv/)
  await tabTo(/^Export zip/)
  const download = page.waitForEvent('download')
  await press(page, 'Enter')
  const zip = join(place, 'match.zip')
  await (await download).saveAs(zip)
  const [video] = film(zip, place)
  expectVideo(video!, list, 60, 'sound')
})

/**
 * Cuts are kept in whole milliseconds, a little before the frames they mean. The first kind of cut
 * here is then always too short by a third of one, and the second too long by two thirds. Added up,
 * that once lost a frame or added one from the 13th cut on.
 */
const MANY: [ending: string, rate: Rate, first: number][] = LONG
  ? ['mkv', 'mp4'].flatMap((ending) => ([60, 59.94, 30, 29.97] as const).flatMap((rate) =>
    [0, 1].map((first) => [ending, rate, first] as [string, Rate, number])))
  : [['mkv', 60, 0], ['mp4', 60, 1]]
for (const [ending, rate, first] of MANY) {
  test(`100 cuts have exactly the marked frames: ${ending}, ${rate} fps, from ${first}`, async ({ page }) => {
    const place = mkdtempSync(join(folder, 'many-'))
    const recording = join(place, `match.${ending}`)
    record(recording, Math.ceil(2130 / rate), rate, 'sound')
    await openRecording(page, recording)
    const list: Cut[] = Array.from({ length: 100 }, (_, i) => [i * 21 + first, i * 21 + first + 14])
    for (const [from, to] of list) {
      await clock(page).fill((from / rate + 0.002).toFixed(3))
      await press(page, 'Enter', 'i', ...Array.from({ length: to - from }, () => 'ArrowRight'), 'o')
    }
    await expect(cuts(page)).toHaveCount(100)
    const [video] = film(await exportZip(page, place), place)
    expect(numbersIn(video!, '320:180:0:0')).toEqual(framesOf(list))
  })
}
