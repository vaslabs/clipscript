import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { clock, cuts, cutTimes, openRecording, press } from './editor.ts'
import { expect, numberIn, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-editing-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const SECOND = 'Shift+ArrowRight'
/** Cuts 1–2, 3–5 and 6–6.05, with the keyboard only. */
const THREE = [SECOND, 'i', SECOND, 'o', SECOND, 'i', SECOND, SECOND, 'o',
  SECOND, 'i', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'o']
const [ONE, TWO, SHORT] = ['00:01 – 00:02', '00:03 – 00:05', '00:06 – 00:06.05']

test('three cuts with only the keyboard, then reorder, trim, delete and undo', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE)
  expect(await cutTimes(page)).toEqual([ONE, TWO, SHORT])
  await expect(page.getByTestId('length')).toHaveText('00:03.05')

  await press(page, 'Alt+ArrowUp', 'Alt+ArrowUp')
  expect(await cutTimes(page)).toEqual([SHORT, ONE, TWO])
  await press(page, 'ArrowDown', SECOND, 'ArrowLeft', ']')
  expect(await cutTimes(page)).toEqual([SHORT, '00:01 – 00:01.983', TWO])
  await press(page, 'Delete')
  expect(await cutTimes(page)).toEqual([SHORT, TWO])

  await press(page, 'Control+z')
  expect(await cutTimes(page)).toEqual([SHORT, '00:01 – 00:01.983', TWO])
  await press(page, 'Control+z', 'Control+z', 'Control+z')
  expect(await cutTimes(page)).toEqual([ONE, TWO, SHORT])
  await press(page, 'Control+Shift+z')
  expect(await cutTimes(page)).toEqual([ONE, SHORT, TWO])
})

test('the picture is the frame that the clock says', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'l', 'ArrowRight', 'ArrowRight', 'ArrowRight')
  await expect(clock(page)).toHaveValue('00:05.050')
  await expect.poll(() => numberIn(page, 'video')).toBe(303)
  await press(page, 'ArrowLeft')
  await expect.poll(() => numberIn(page, 'video')).toBe(302)
  await clock(page).fill('0201')
  await press(page, 'Enter')
  await expect(clock(page)).toHaveValue('00:11.983')
  await expect.poll(() => numberIn(page, 'video')).toBe(719)
  await expect(page.getByRole('status')).toContainText('The recording is 00:12 long.')
})

test('marking while it plays keeps playing, and marks what was on screen', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'i', ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.waitForTimeout(700)
  await press(page, 'o')
  await expect(cuts(page)).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await press(page, 'k')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  const shown = Number((await clock(page).inputValue()).split(':')[1])
  await expect.poll(() => numberIn(page, 'video')).toBe(Math.floor((shown + 0.001) * 60))
})

test('O without I, or before it, adds nothing and says why', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'o')
  await expect(page.getByRole('status')).toContainText('Press I where the cut starts')
  await press(page, 'l', 'i', 'j', 'o')
  await expect(page.getByRole('status')).toContainText('The end has to come after the start.')
  await expect(cuts(page)).toHaveCount(0)
})

test('typing in a field never triggers a shortcut', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE)
  await clock(page).click()
  await press(page, 'i', 'o', 'Delete', '[')
  await expect(cuts(page)).toHaveCount(3)
  await press(page, 'Escape')
  await page.getByRole('button', { name: /^Clip: / }).click()
  await page.getByRole('menuitem', { name: 'Rename this clip' }).click()
  await page.getByLabel('Name', { exact: true }).fill('')
  await page.keyboard.type('i o l goal')
  await press(page, 'Enter')
  await expect(page.getByRole('button', { name: 'Clip: i o l goal' })).toBeVisible()
  await expect(cuts(page)).toHaveCount(3)
})

test('times can be typed, and wrong ones are refused', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE.slice(0, 4))
  await page.getByLabel('Start', { exact: true }).fill('0001.5')
  await press(page, 'Enter')
  expect(await cutTimes(page)).toEqual(['00:01.5 – 00:02'])
  await page.getByLabel('End', { exact: true }).fill('0:01')
  await press(page, 'Enter')
  await expect(page.getByRole('status')).toContainText('The end must be after the start.')
  await page.getByLabel('End', { exact: true }).fill('soon')
  await press(page, 'Enter')
  await expect(page.getByRole('status')).toContainText('Type a time like 31:09')
  expect(await cutTimes(page)).toEqual(['00:01.5 – 00:02'])
})

test('an edge can be dragged, as one step to undo', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE.slice(0, 4))
  await page.getByRole('button', { name: 'Show less time' }).click()
  const edge = page.getByTestId('close-up').locator('.hd.b')
  const box = (await edge.boundingBox())!
  const lane = (await page.getByTestId('close-up').boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  // The edge starts at 2 s, and passes the start of the cut on the way.
  for (const by of [1, 6, -1.8, 3])
    await page.mouse.move(box.x + 4 + lane.width * by / 10, y, { steps: 4 })
  await page.mouse.up()
  const [times] = await cutTimes(page)
  expect(times).toMatch(/^00:01 – 00:0(4\.9|5)/)
  await press(page, 'Control+z')
  expect(await cutTimes(page)).toEqual([ONE])
})

test('the mouse does what the keys do, and Space still plays afterwards', async ({ page }) => {
  await openRecording(page, recording)
  await page.getByRole('button', { name: 'Start cut' }).click()
  await page.getByRole('slider', { name: 'Whole recording' }).click()
  await page.getByRole('button', { name: 'End cut' }).click()
  await expect(cuts(page)).toHaveCount(1)
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(cuts(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Remove cut 1' }).click()
  await expect(cuts(page)).toHaveCount(0)
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(cuts(page)).toHaveCount(1)
})

test('Space plays after choosing from a menu with the mouse', async ({ page }) => {
  await openRecording(page, recording)
  await page.getByRole('button', { name: /^Clip: / }).click()
  await page.getByRole('menuitem', { name: 'New clip' }).click()
  await expect(page.getByRole('button', { name: 'Clip: Clip 2' })).toBeVisible()
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('a cut can be dragged to another place in the list', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE)
  await cuts(page).nth(2).dragTo(cuts(page).nth(0))
  await expect.poll(() => cutTimes(page)).toEqual([SHORT, ONE, TWO])
})

test('single letters can be turned off, and stay off', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, '?')
  await page.getByLabel('Turn off shortcuts that are a single letter').check()
  await press(page, 'Escape', 'i')
  await expect(page.getByRole('button', { name: 'Start cut' })).toBeVisible()
  await openRecording(page, recording)
  await press(page, 'i', SECOND)
  await expect(page.getByRole('button', { name: 'Start cut' })).toBeVisible()
  await expect(clock(page)).toHaveValue('00:01.000')
})

test('a cut to the very end is not past the end of the file', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'l', 'i')
  await clock(page).fill('9999:00')
  await press(page, 'Enter', 'o')
  await page.getByRole('tab', { name: 'Script' }).click()
  const script = await page.getByRole('region', { name: 'Script' }).innerText()
  const [, minutes, seconds] = /\[\S+ (\d+):([\d.]+)\]/.exec(script)!
  const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'csv=p=0', recording], { encoding: 'utf8' }))
  const end = Number(minutes) * 60 + Number(seconds)
  expect(end).toBeLessThanOrEqual(length)
  expect(end).toBeGreaterThan(length - 0.03)
})

test('a file that cannot be opened gives a way out', async ({ page }) => {
  await page.goto('./')
  const command = page.getByText(/^ffmpeg -i/)
  // MPEG-2, which this browser has no decoder for.
  const old = join(folder, 'old.mkv')
  run('ffmpeg', ['-v', 'error', '-i', recording, '-t', '1', '-c:v', 'mpeg2video', old])
  await page.getByTestId('file').setInputFiles(old)
  await expect(page.getByRole('heading', { name: "This browser can't play this file" })).toBeVisible()
  await expect(command).toHaveText('ffmpeg -i "old.mkv" -c:v libx264 -crf 18 -c:a aac out.mp4')
  // The command has to work, too.
  const fixed = join(folder, 'fixed.mp4')
  run('ffmpeg', ['-v', 'error', '-i', old, '-c:v', 'libx264', '-crf', '18', '-c:a', 'aac', fixed])
  await page.getByTestId('file').setInputFiles(fixed)
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
})

test('other files are refused with their own reason, and no command', async ({ page }) => {
  await page.goto('./')
  for (const [text, title] of [['', 'This file is empty'], ['hello', 'No video found in this file']]) {
    await page.getByTestId('file').setInputFiles({
      name: 'notes.mkv', mimeType: 'video/x-matroska', buffer: Buffer.from(text!),
    })
    await expect(page.getByRole('heading', { name: title! })).toBeVisible()
    await expect(page.getByText(/^ffmpeg/)).toHaveCount(0)
  }
})

test('a file whose times start late shows the frame that the clock says', async ({ page }) => {
  const late = join(folder, 'late.mkv')
  run('ffmpeg', ['-v', 'error', '-i', recording, '-c', 'copy', '-output_ts_offset', '5', late])
  await openRecording(page, late)
  await press(page, 'i', SECOND, SECOND)
  await expect(clock(page)).toHaveValue('00:02.000')
  await expect.poll(() => numberIn(page, 'video')).toBe(120)
  await press(page, ' ')
  await page.waitForTimeout(500)
  await press(page, 'o', 'k')
  const [times] = await cutTimes(page)
  expect(times).toMatch(/^00:00 – 00:02\./)
  const shown = Number((await clock(page).inputValue()).split(':')[1])
  await expect.poll(() => numberIn(page, 'video')).toBe(Math.floor((shown + 0.001) * 60))
})

/** The number in what a person sees: the player, or the picture that covers it. */
const onScreen = async (page: Page) =>
  numberIn(page, await page.locator('.still').isVisible() ? '.still' : 'video')

test('the picture before a late sound can be seen, stepped through and cut', async ({ page }) => {
  const late = join(folder, 'late-sound.mkv')
  run('ffmpeg', ['-v', 'error', '-itsoffset', '0.5', '-i', recording, '-i', recording,
    '-map', '1:v', '-map', '0:a', '-c', 'copy', late])
  await openRecording(page, late)
  await expect.poll(() => onScreen(page)).toBe(0)
  await press(page, 'ArrowRight', 'ArrowRight')
  await expect(clock(page)).toHaveValue('00:00.033')
  await expect.poll(() => onScreen(page)).toBe(2)
  await press(page, 'i', SECOND)
  await expect.poll(() => onScreen(page)).toBe(62)
  await expect(page.locator('.still')).toBeHidden()
  await press(page, 'o', 'Shift+ArrowLeft')
  await expect.poll(() => onScreen(page)).toBe(2)
  expect((await cutTimes(page))[0]).toMatch(/^00:00\.033 – 00:01\.033/)
  // Playing goes on with the player's own picture.
  await press(page, ' ')
  await expect(page.locator('.still')).toBeHidden()
  await page.waitForTimeout(400)
  await press(page, 'k')
  const shown = Number((await clock(page).inputValue()).split(':')[1])
  await expect.poll(() => onScreen(page)).toBe(Math.floor((shown + 0.001) * 60))
})

test('the first jumps in an MP4 that starts at 5 s arrive', async ({ page }) => {
  const late = join(folder, 'from-5-s.mp4')
  run('ffmpeg', ['-v', 'error', '-i', recording, '-c', 'copy', '-output_ts_offset', '5', late])
  await openRecording(page, late)
  // Its sound starts 21 ms before its picture, so ffmpeg finds these frames at 1, 2 and 7 s, too.
  for (const [key, frame] of [[SECOND, 59], [SECOND, 119], ['l', 419], ['j', 119]] as const) {
    await press(page, key)
    await expect.poll(() => onScreen(page)).toBe(frame)
  }
})

test("sound that can't be played here is said, and the rest works", async ({ page }) => {
  const other = join(folder, 'ac3.mkv')
  run('ffmpeg', ['-v', 'error', '-i', recording, '-c:v', 'copy', '-c:a', 'ac3', other])
  await openRecording(page, other)
  await expect(page.getByText("This browser can't play its sound")).toBeVisible()
  await press(page, 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(1)
})
