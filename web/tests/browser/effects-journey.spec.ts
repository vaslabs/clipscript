/** From an empty page to a finished video, with the real command line at the end. */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { STEPS } from '../../src/model/steps.ts'
import { measureTone, run, soundIn } from '../media.ts'
import { clock, cuts, expectSaved, openRecording, press } from './editor.ts'
import {
  add, answerWith, chooseWhole, makePicture, makeTone, names, panel, plainInput, row, SECOND, type,
} from './effecting.ts'
import { expect, test } from './fixtures.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
const RATE = 30
let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-journey-'))
  recording = join(folder, 'match.mkv')
  // Blue, with a green square of 64 pixels in the middle and a tone of 440 Hz.
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    `color=0x2040a0:s=640x360:r=${RATE}:d=14,drawbox=x=288:y=148:w=64:h=64:color=0x20c040:t=fill`,
    '-f', 'lavfi', '-i', 'sine=440:d=14', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', recording])
})
test.afterAll(() => rmSync(folder, { recursive: true }))

/** One of the project's own scripts, without the user's personal steps. */
async function tool(name: string, args: string[], cwd: string): Promise<string> {
  const env = { ...process.env, CLIPSCRIPT_EXTENSIONS: join(folder, 'none') }
  return (await promisify(execFile)(join(ROOT, name), args, { cwd, env })).stdout
}

async function goTo(page: Page, time: string) {
  await clock(page).fill(time)
  await press(page, 'Enter')
}

async function cut(page: Page, from: string, seconds: number) {
  await goTo(page, from)
  await press(page, 'i', ...Array.from({ length: seconds }, () => SECOND), 'o')
}

async function write(page: Page, words: string) {
  await press(page, 't')
  await page.keyboard.type(words)
  await press(page, 'Enter')
}

async function exportTo(page: Page, name: string): Promise<string> {
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  const download = page.waitForEvent('download')
  await press(page, 'Control+s', 'Enter')
  const zip = join(folder, `${name}.zip`)
  await (await download).saveAs(zip)
  const to = join(folder, name)
  mkdirSync(to)
  run('unzip', ['-q', zip, '-d', to])
  return to
}

/** A project without what is new in every copy: the ids, and when it was changed. */
function content(at: string): unknown {
  const project = JSON.parse(readFileSync(join(at, 'project.json'), 'utf8'))
  const media = new Map(project.media.map((one: { id: string; name: string }) => [one.id, one.name]))
  return JSON.parse(JSON.stringify(project), (key, value: unknown) =>
    key === 'mediaId' ? media.get(value) : ['id', 'updatedAt'].includes(key) ? undefined : value)
}

type Color = [red: number, green: number, blue: number]
/** One frame of a video, as a way to count the pixels of a kind in a part of it. */
function frameAt(path: string, time: number) {
  const [width, height] = sizeOf(path)
  const raw = run('ffmpeg', ['-v', 'error', '-ss', String(time), '-i', path, '-frames:v', '1',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
  return (kind: (...color: Color) => boolean, [from, to]: [number, number] = [0, 1]) => {
    let found = 0
    for (let i = Math.round(from * height) * width; i < Math.round(to * height) * width; i++)
      if (kind(raw[i * 3]!, raw[i * 3 + 1]!, raw[i * 3 + 2]!)) found++
    return found
  }
}
const isGreen = (...[r, g, b]: Color) => g > 130 && r < 90 && b < 110
const isYellow = (...[r, g, b]: Color) => r > 200 && g > 160 && b < 90
const isWhite = (...[r, g, b]: Color) => Math.min(r, g, b) > 220
const isRed = (...[r, g, b]: Color) => r > 180 && g < 70 && b < 70
const isBright = (...[r, g, b]: Color) => Math.max(r, g, b) > 40
const isColored = (...color: Color) => Math.max(...color) - Math.min(...color) > 40

const loudest = (sound: Float32Array) => sound.reduce((most, one) => Math.max(most, Math.abs(one)), 0)

const probe = (path: string, entries: string) => run('ffprobe', ['-v', 'error', '-select_streams', 'v',
  '-show_entries', entries, '-of', 'csv=p=0', path]).toString().trim()
function sizeOf(path: string): [number, number] {
  const [width, height] = probe(path, 'stream=width,height').split(',').map(Number)
  return [width!, height!]
}
const lengthOf = (path: string) => Number(probe(path, 'format=duration'))

const TOP: [number, number] = [0, 0.35]
const BOTTOM: [number, number] = [0.65, 1]

test('captions, zoom, a logo, music and a fade, as a person adds them, are in the video', async ({ page }) => {
  test.setTimeout(180_000)
  await plainInput(page)
  await openRecording(page, recording)
  await cut(page, '0001', 3)
  // A caption from 1 s to 2 s into the first cut.
  await goTo(page, '0002')
  await write(page, 'GOAL')
  await type(page, 'Ends', '00:03')
  await row(page, 'Text').getByRole('radio', { name: 'Yellow' }).click()
  await cut(page, '0006', 2)
  await add(page, 'Slow')
  await add(page, 'Zoom')
  await expect(panel(page).getByRole('heading')).toContainText('2 s of recording, plays for 4 s')

  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await answerWith(page, makePicture(folder, 'badge.png', '0xff0000'), () => add(page, 'Logo'))
  await answerWith(page, makeTone(folder, 'song.wav', 10), () => add(page, 'Music'))
  await add(page, 'Mute')
  await add(page, 'Fade out')
  await expect.poll(() => names(page)).toEqual(['Mute', 'Logo', 'Music', 'Fade out'])
  await expect(page.getByTestId('length')).toHaveText('00:07')

  const project = await exportTo(page, 'made')
  run('cp', [recording, project])
  await tool('make-video.sh', ['Clip-1.clj', 'out.mp4'], project)
  const video = join(project, 'out.mp4')
  expect(sizeOf(video)).toEqual([1080, 1920])
  expect(lengthOf(video)).toBeGreaterThan(6.95)
  expect(lengthOf(video)).toBeLessThan(7.05)
  expect(Number(probe(video, 'stream=nb_frames'))).toBe(7 * RATE)

  // The caption: at the bottom, and only while it should be there.
  const [before, during, after] = [0.5, 1.5, 2.5].map((at) => frameAt(video, at)) as
    [ReturnType<typeof frameAt>, ReturnType<typeof frameAt>, ReturnType<typeof frameAt>]
  expect(during(isYellow, BOTTOM)).toBeGreaterThan(5000)
  expect(during(isYellow, TOP)).toBe(0)
  expect(before(isYellow)).toBe(0)
  expect(after(isYellow)).toBe(0)

  // The square: 64 pixels become 341 on the phone's picture, and twice that with the zoom.
  const plain = Math.sqrt(before(isGreen))
  const zoomed = Math.sqrt(frameAt(video, 5)(isGreen))
  expect(plain).toBeGreaterThan(320)
  expect(plain).toBeLessThan(360)
  expect(zoomed / plain).toBeGreaterThan(1.9)
  expect(zoomed / plain).toBeLessThan(2.1)

  // The logo is 15% of the width, twice as wide as high, at the top all the time.
  for (const frame of [before, frameAt(video, 5)]) {
    expect(frame(isRed, TOP)).toBeGreaterThan(162 * 81 * 0.9)
    expect(frame(isRed, BOTTOM)).toBe(0)
  }

  // The last second goes to black and silence.
  const brightness = [5.9, 6.5, 6.95].map((at) => {
    const frame = frameAt(video, at)
    return [frame(isBright), frame(isGreen)] as const
  })
  expect(brightness[0]![1]).toBeGreaterThan(400_000)
  expect(brightness[1]![1]).toBe(0)
  expect(brightness[1]![0]).toBeGreaterThan(400_000)
  expect(brightness[2]![0]).toBe(0)

  // Mute took the recording's tone away, and the music is there until it fades.
  const { left } = soundIn(video)
  const part = (from: number, to: number) => left.slice(from * 48000, to * 48000)
  expect(measureTone(part(1, 5), 330).level).toBeGreaterThan(0.03)
  expect(measureTone(part(1, 5), 440).level).toBeLessThan(0.002)
  expect(loudest(part(6.9, 7))).toBeLessThan(loudest(part(1, 5)) * 0.2)
})

test('every effect there is goes through the zip and the command line', async ({ page }) => {
  test.setTimeout(240_000)
  await plainInput(page)
  await openRecording(page, recording)
  await cut(page, '0001', 2)
  for (const name of ['Text', 'Slow', 'Zoom', 'Crop', 'Mute', 'Volume', 'Reduce noise', 'Shake', 'Black and white',
    'Old tape']) await add(page, name)
  await row(page, 'Text').locator('.t').click()
  await page.getByRole('textbox', { name: 'Words' }).fill('say "what"; \\ é')
  await press(page, 'Enter')
  await cut(page, '0006', 2)
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await panel(page).getByRole('radio', { name: 'Whole picture' }).click()
  await add(page, 'Fade out')
  await answerWith(page, makeTone(folder, 'track 1.wav', 5), () => add(page, 'Music'))
  await answerWith(page, makePicture(folder, 'logo.png', '0xff0000'), () => add(page, 'Logo'))
  await expect(row(page, 'Logo')).toBeVisible()
  await expectSaved(page)

  const first = await exportTo(page, 'every')
  const { clips } = JSON.parse(readFileSync(join(first, 'project.json'), 'utf8'))
  const used = new Set([...clips[0].finish, ...clips[0].parts.flatMap((one: { effects: [] }) => one.effects)]
    .map((one: { type: string }) => one.type))
  expect([...used].toSorted()).toEqual(STEPS.map((one) => one.type).toSorted())

  // Back in through the page, and out again: nothing is lost or changed.
  const address = page.url()
  await page.getByTestId('file').setInputFiles(join(folder, 'every.zip'))
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  expect(page.url()).not.toBe(address)
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  const second = await exportTo(page, 'again')
  expect(content(second)).toEqual(content(first))
  expect(readFileSync(join(second, 'Clip-1.clj'), 'utf8')).toBe(readFileSync(join(first, 'Clip-1.clj'), 'utf8'))

  run('cp', [recording, second])
  expect(await tool('check.sh', ['Clip-1.clj'], second)).toMatch(/is fine: 1080x1920, 30 fps, 00:06, with sound/)
  await tool('make-video.sh', ['Clip-1.clj', 'out.mp4'], second)
  const video = join(second, 'out.mp4')
  expect(sizeOf(video)).toEqual([1080, 1920])
  expect(Math.abs(lengthOf(video) - 6)).toBeLessThan(0.05)
  // The first cut has no color and has words; the second is as it was recorded.
  const [gray, color] = [frameAt(video, 1), frameAt(video, 4.5)]
  expect(gray(isWhite, BOTTOM)).toBeGreaterThan(2000)
  expect(gray(isColored, [0.4, 0.6])).toBeLessThan(1080 * 384 * 0.02)
  expect(color(isColored, [0.4, 0.6])).toBeGreaterThan(1080 * 384 * 0.9)
  expect(color(isWhite, BOTTOM)).toBe(0)
})
