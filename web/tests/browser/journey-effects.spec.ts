/**
 * The "Skill issue" clip, made as a person would, exported, and made into a video by the real
 * make-video.sh: a caption on the goal, the goal again slowly, closer and shaken, and a handle,
 * music and a phone's shape for the whole clip. Then every frame of the video is looked at.
 *
 * `JOURNEYS=long npm run test:browser -- journey-effects` also tries other speeds, 30 fps and .mp4.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { BEEP_AT, GRID, makeRecording, measureTone, readNumber, run, soundIn } from '../media.ts'
import { ROOT } from '../reference/command-line.ts'
import { clock, cuts, expectSaved, openRecording, press } from './editor.ts'
import {
  add, answerWith, chooseWhole, makeTone, names, openRow, panel, plainInput, row, SECOND, type,
} from './effecting.ts'
import { expect, test } from './fixtures.ts'

const LONG = process.env['JOURNEYS'] === 'long'
// One at a time: each makes a video, which takes the whole machine.
test.describe.configure({ mode: 'default', timeout: LONG ? 300_000 : 60_000 })

let folder: string
test.beforeAll(() => { folder = mkdtempSync(join(tmpdir(), 'studio-skill-issue-')) })
test.afterAll(() => rmSync(folder, { recursive: true, force: true }))

async function goTo(page: Page, time: string) {
  await clock(page).fill(time)
  await press(page, 'Enter')
}

/** Exports the zip, unpacks it next to the recording and does what READ-ME.md says. */
async function film(page: Page, place: string): Promise<string> {
  const download = page.waitForEvent('download')
  await press(page, 'Control+s', 'Enter')
  const zip = join(place, 'match.zip')
  await (await download).saveAs(zip)
  run('unzip', ['-q', zip, '-d', place])
  const command = readFileSync(join(place, 'READ-ME.md'), 'utf8').split('\n')
    .find((line) => line.includes('make-video.sh'))!.trim()
  const env = { ...process.env, CLIPSCRIPT_EXTENSIONS: join(folder, 'no-extensions') }
  execFileSync('timeout', ['200', 'bash', '-c', command.replace('/path/to/clipscript', ROOT)],
    { cwd: place, env, stdio: 'pipe' })
  return join(place, command.split(' ').at(-1)!)
}

/** Every frame of a video, made smaller, as rows of gray or colored pixels. */
function framesOf(video: string, filter: string, size: number, format: 'gray' | 'rgb24'): Buffer[] {
  const raw = run('ffmpeg', ['-v', 'error', '-i', video, '-an', '-fps_mode', 'passthrough', '-vf', filter,
    '-pix_fmt', format, '-f', 'rawvideo', '-'])
  return Array.from({ length: raw.length / size }, (_, i) => raw.subarray(i * size, (i + 1) * size))
}

/** The whole recording, 16:9, lies across the middle of the phone's picture. */
const MIDDLE = 'crop=1080:608:0:656'
/**
 * Text is above and below it, on the blurred edges, and the shake moves the middle by less than 10
 * rows. A quarter of the size, without new colors.
 */
const SMALL = { width: 270, height: 480 }
const [ABOVE, BELOW] = [[0, 148], [332, 480]] as const

function pixels(frame: Buffer, [from, to]: readonly [number, number],
  kind: (red: number, green: number, blue: number) => boolean): number {
  let found = 0
  for (let i = from * SMALL.width * 3; i < to * SMALL.width * 3; i += 3)
    if (kind(frame[i]!, frame[i + 1]!, frame[i + 2]!)) found++
  return found
}
// The blurred edges are at most 60% bright.
const isWhite = (red: number, green: number, blue: number) => Math.min(red, green, blue) > 200
const isYellow = (red: number, green: number, blue: number) => red > 190 && green > 140 && blue < 100

/**
 * Words are only counted between these frames, and always in the middle. While they pop up and
 * fade away, for up to `pop` frames, they may be too faint to count, depending on what is behind.
 */
function expectShown(counts: number[], least: number, [start, end]: [number, number], pop: number) {
  const frames = counts.flatMap((one, i) => one > least ? [i] : [])
  expect(frames[0], 'the first frame with the words').toBeGreaterThan(start - 1.01)
  expect(frames.at(-1), 'the last frame with the words').toBeLessThan(end + 0.01)
  const middle = counts.slice(Math.ceil(start + pop), Math.floor(end - pop))
  expect(middle.length).toBeGreaterThan(5)
  expect(Math.min(...middle), 'the words stay').toBeGreaterThan(least)
}

/**
 * The lowest six digits of the number in a picture that is twice as large, towards the left: a
 * frame's number within 64. Squares are 135 pixels then, more than the shake moves them.
 */
function closeUpNumber(frame: Buffer): number {
  // `frame` is a tenth of the size.
  const at = (column: number, square: number) =>
    frame[Math.round((square - 2.25) * 13.5) * 108 + Math.round((column + 0.5) * 13.5)]!
  let number = 0
  for (let digit = 0; digit < 6; digit++) {
    const [plain, swapped] = [at(digit + 2, 3.4), at(digit + 2, 5.6)]
    expect(Math.abs(plain - swapped), `digit ${digit}: ${plain} and ${swapped}`).toBeGreaterThan(100)
    if (plain > swapped) number += 2 ** digit
  }
  return number
}

const KINDS: [ending: string, rate: 60 | 30, factor: number][] = [['mkv', 60, 0.5],
  ...LONG ? [['mp4', 60, 0.5], ['mkv', 30, 0.5], ['mp4', 30, 0.25], ['mkv', 60, 0.8],
    ['mkv', 60, 0.3]] as [string, 60 | 30, number][] : []]
for (const [ending, rate, factor] of KINDS) {
  test(`the "Skill issue" clip: ${ending}, ${rate} fps, speed ${factor}`, async ({ page }) => {
    const place = mkdtempSync(join(folder, 'clip-'))
    const recording = join(place, `match.${ending}`)
    // A low tone on the left all the time, and a high one on the right from 2 s on.
    makeRecording(recording, 6, String(rate))
    await plainInput(page)
    await page.addInitScript(() => Object.assign(window, { showSaveFilePicker: undefined }))
    await openRecording(page, recording)

    // The goal, from 1 s to 3 s, with a caption from 1.5 s to 2.5 s.
    await goTo(page, '0001')
    await press(page, 'i', SECOND, SECOND, 'o')
    await goTo(page, '1.5')
    await press(page, 't')
    await page.keyboard.type('What a goal')
    await press(page, 'Enter')
    await type(page, 'Ends', '00:02.5')

    // Again, from 1.5 s to 2.4 s: slow, close, shaken for 0.3 s, and with the words.
    await goTo(page, '1.5')
    await press(page, 'i')
    await goTo(page, '2.4')
    await press(page, 'o')
    await expect(cuts(page)).toHaveCount(2)
    await add(page, 'Slow')
    await type(page, 'Speed, typed', String(factor))
    await add(page, 'Zoom')
    await row(page, 'Zoom').getByRole('radio', { name: 'Left', exact: true }).click()
    await goTo(page, '1.8')
    await add(page, 'Shake')
    await type(page, 'Strength, typed', '2%')
    await type(page, 'Ends', '00:02.1')
    await add(page, 'Text')
    await page.keyboard.type('Skill issue')
    await press(page, 'Enter')
    await row(page, 'Text').getByRole('radio', { name: 'Big' }).click()
    await row(page, 'Text').getByRole('radio', { name: 'Yellow' }).click()
    await type(page, 'Starts', '00:01.6')
    await type(page, 'Ends', '00:02.3')

    // The song is somewhere else, so the video can only have it from the zip.
    // The whole clip: a phone's shape with the whole picture, a handle and music.
    await chooseWhole(page)
    await panel(page).getByRole('radio', { name: 'Vertical' }).click()
    await panel(page).getByRole('radio', { name: 'Whole picture' }).click()
    await add(page, 'Text')
    await page.keyboard.type('@skill.issue')
    await press(page, 'Enter')
    await openRow(page, 'Text')
    await row(page, 'Text').getByRole('radio', { name: 'Small' }).click()
    await row(page, 'Text').getByRole('radio', { name: 'Top', exact: true }).click()
    await answerWith(page, makeTone(folder, 'song (1).wav', 12), () => add(page, 'Music'))
    await expect.poll(() => names(page)).toEqual(['Text', 'Music'])
    await expectSaved(page)
    const video = await film(page, place)

    // Size, rate and length: 2 s, then 0.9 s slowly.
    const facts = run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries',
      'stream=width,height,r_frame_rate', '-of', 'csv=p=0', video]).toString().trim()
    expect(facts).toBe(`1080,1920,${rate}/1`)
    const goal = 2 * rate
    const slow = Math.round(0.9 / factor * rate)
    const numbers = framesOf(video, `${MIDDLE},scale=${GRID.width}:${GRID.height}:flags=area`,
      GRID.width * GRID.height, 'gray')
    expect(Math.abs(numbers.length - goal - slow), `${numbers.length} frames`).toBeLessThanOrEqual(1)

    // The goal has exactly its frames.
    expect(numbers.slice(0, goal).map(readNumber)).toEqual(Array.from({ length: goal }, (_, i) => rate + i))
    // The replay is twice as large, and goes through all its frames in order, at its speed.
    const close = framesOf(video, `${MIDDLE},scale=108:61:flags=area`, 108 * 61, 'gray').slice(goal)
    const first = 1.5 * rate
    const shown = close.map((frame) => (closeUpNumber(frame) - first % 64 + 64) % 64)
    for (const [i, one] of shown.entries())
      expect(Math.abs(one - i * factor), `frame ${i} of the replay: ${shown}`).toBeLessThanOrEqual(1.01)
    expect(shown).toEqual(shown.toSorted((a, b) => a - b))
    expect(new Set(shown).size).toBe(Math.round(0.9 * rate))

    // Slow motion repeats frames. Only while it shakes do two of the same look different.
    if (factor === 0.5) {
      const moving = close.flatMap((frame, i) => {
        if (!i || shown[i] !== shown[i - 1]) return []
        const change = frame.reduce((sum, one, at) => sum + Math.abs(one - close[i - 1]![at]!), 0)
        return change / frame.length > 1 ? [i / rate] : []
      })
      expect(moving.length).toBeGreaterThan(5)
      // From 1.8 s to 2.1 s in the recording.
      expect(moving[0]).toBeGreaterThan(0.6 - 0.02)
      expect(moving.at(-1)).toBeLessThan(1.2 + 0.02)
    }

    // Words are there when they should be, and only then.
    const small = framesOf(video, `scale=${SMALL.width}:${SMALL.height}:flags=neighbor`,
      SMALL.width * SMALL.height * 3, 'rgb24')
    const counted = (where: readonly [number, number], kind: typeof isWhite) =>
      small.map((one) => pixels(one, where, kind))
    const inReplay = (at: number) => goal + (at - 1.5) / factor * rate
    const pop = 0.2 * rate
    expectShown(counted(BELOW, isWhite), 100, [0.5 * rate, 1.5 * rate], pop)
    expectShown(counted(BELOW, isYellow), 100, [inReplay(1.6), inReplay(2.3)], pop)
    expectShown(counted(ABOVE, isWhite), 20, [0, small.length], pop)
    expect(Math.max(...counted(ABOVE, isYellow))).toBe(0)

    // The music is there all the time. The recording's tone is as high as before, also slowly.
    const { left, right } = soundIn(video)
    const replay = 0.9 / factor
    expect(Math.abs(left.length / 48_000 - 2 - replay)).toBeLessThan(0.06)
    for (const [from, to] of [[0.1, 1.9], [2.1, 1.9 + replay]] as const) {
      expect(measureTone(part(left, from, to), 330).level).toBeGreaterThan(0.03)
      expect(pitchNear(part(left, from, to), 440), 'the pitch').toBeLessThan(5)
      expect(measureTone(part(left, from, to), 440 * factor).level).toBeLessThan(0.03)
    }
    // The high tone starts at 2 s of the recording: at the same moment of the slow picture.
    const high = 2 + (BEEP_AT - 1.5) / factor
    expect(measureTone(part(right, 2.05, high - 0.08), 880).level).toBeLessThan(0.03)
    expect(measureTone(part(right, high + 0.08, 1.95 + replay), 880).level).toBeGreaterThan(0.2)
  })
}

const part = (sound: Float32Array, from: number, to: number) =>
  sound.subarray(Math.round(from * 48_000), Math.round(to * 48_000))

/** How many Hz the loudest pitch is away from the wanted one, and that it is really there. */
function pitchNear(sound: Float32Array, wanted: number): number {
  // Slowed sound is stitched together, so only a short piece is one clean tone.
  const piece = sound.subarray(0, 9600)
  const levels = Array.from({ length: 81 }, (_, i) => {
    const pitch = wanted * (0.2 + i * 0.02)
    return { pitch, level: measureTone(piece, pitch).level }
  })
  const loudest = levels.reduce((most, one) => one.level > most.level ? one : most)
  expect(loudest.level).toBeGreaterThan(0.2)
  return Math.abs(loudest.pitch - wanted)
}
