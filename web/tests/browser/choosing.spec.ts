import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { clock, cuts, cutTimes, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-choosing-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 60)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const SECOND = 'Shift+ArrowRight'
const THREE = [SECOND, 'i', SECOND, SECOND, 'o', SECOND, 'i', SECOND, SECOND, 'o',
  SECOND, 'i', SECOND, SECOND, 'o']
const [ONE, TWO, LAST] = ['00:01 – 00:03', '00:04 – 00:06', '00:07 – 00:09']

const block = (page: Page, number: number) =>
  page.getByTestId('close-up').getByRole('button', { name: `Cut ${number}`, exact: true })

test('a click on a handle changes nothing, and a drag moves the edge as far as the pointer',
  async ({ page }) => {
    await openRecording(page, recording)
    await press(page, ...THREE)
    for (const [side, away] of [['a', 7], ['b', 1]] as const) {
      const box = (await page.getByTestId('close-up').locator(`.hd.${side}`).boundingBox())!
      await page.mouse.click(box.x + away, box.y + box.height / 2)
    }
    expect(await cutTimes(page)).toEqual([ONE, TWO, LAST])

    const box = (await page.getByTestId('close-up').locator('.hd.b').boundingBox())!
    const lane = (await page.getByTestId('close-up').boundingBox())!
    await page.mouse.move(box.x + 1, box.y + 5)
    await page.mouse.down()
    await page.mouse.move(box.x + 1 + lane.width / 30, box.y + 5, { steps: 5 })
    await page.mouse.up()
    const end = /– 00:([\d.]+)$/.exec((await cutTimes(page))[2]!)![1]
    expect(Math.abs(Number(end) - 10)).toBeLessThan(0.04)
    await expect(page.getByRole('status')).toContainText(/^Cut 3 now ends at 00:(10|09\.9|10\.1)\./)
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    expect(await cutTimes(page)).toEqual([ONE, TWO, LAST])
  })

test('blocks have their true width, and short ones have no handles', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'i', 'ArrowRight', 'ArrowRight', 'o')
  expect((await block(page, 1).boundingBox())!.width).toBeCloseTo(3, 0)
  await press(page, SECOND, 'i', SECOND, 'o')
  const lane = (await page.getByTestId('close-up').boundingBox())!
  expect((await block(page, 2).boundingBox())!.width).toBeCloseTo(lane.width / 30, 0)
  await expect(page.getByTestId('close-up').locator('.hd')).toHaveCount(2)
  await page.getByRole('button', { name: 'Show more time' }).click()
  await expect(page.getByTestId('close-up').locator('.hd')).toHaveCount(0)
})

test('Delete removes the cut that has the focus', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE)
  await page.getByRole('button', { name: /^Cut 1, / }).focus()
  await press(page, 'Delete')
  expect(await cutTimes(page)).toEqual([TWO, LAST])
  // The focus stays in the list, on the cut that is now chosen.
  await expect(page.getByRole('button', { name: /^Cut 1, / })).toBeFocused()
  await press(page, 'ArrowDown')
  await expect(page.getByRole('button', { name: /^Cut 2, / })).toBeFocused()
  await press(page, 'Alt+ArrowUp')
  expect(await cutTimes(page)).toEqual([LAST, TWO])
  await expect(page.getByRole('button', { name: /^Cut 1, / })).toBeFocused()
  await press(page, 'Delete')
  expect(await cutTimes(page)).toEqual([TWO])
  await expect(page.getByRole('status')).toContainText('Cut 1 removed.')
})

test('without the focus in the list, choosing a cut leaves it alone', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE, 'ArrowUp')
  await expect(clock(page)).toHaveValue('00:04.000')
  await expect(page.locator('.cuts :focus')).toHaveCount(0)
  await expect(cuts(page)).toHaveCount(3)
})

test('choosing a cut shows all of it, with room around it', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, SECOND, 'i', 'l', 'l', 'l', 'l', 'l', 'o', 'l', 'l', 'i', SECOND, SECOND, 'o')
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Show less time' }).click()
  await press(page, 'ArrowUp')
  const lane = (await page.getByTestId('close-up').boundingBox())!
  const box = (await block(page, 1).boundingBox())!
  expect(box.width / lane.width).toBeGreaterThan(0.3)
  expect(lane.width / box.width).toBeGreaterThan(1.49)
  // In the middle, unless the recording starts there.
  expect(box.x).toBeGreaterThanOrEqual(lane.x)
  expect(box.x + box.width).toBeLessThanOrEqual(lane.x + lane.width)
  await press(page, 'ArrowDown')
  const next = (await block(page, 2).boundingBox())!
  expect(next.x).toBeGreaterThanOrEqual(lane.x)
  expect(next.x + next.width).toBeLessThanOrEqual(lane.x + lane.width)
})

test('the chosen cut in the overview is taller, not white', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE)
  const looks = (selector: string) => page.getByRole('slider').locator(selector).first()
    .evaluate((one) => [one.clientHeight, getComputedStyle(one).backgroundColor])
  const [height, color] = await looks('i.sel')
  expect(height).toBe(20)
  expect(await looks('i:not(.sel)')).toEqual([12, color])
})

test('Home, End and the Page keys move the overview slider', async ({ page }) => {
  await openRecording(page, recording)
  await page.getByRole('slider').focus()
  await press(page, 'PageUp')
  await expect(clock(page)).toHaveValue('00:06.000')
  await press(page, 'PageUp', 'PageDown')
  await expect(clock(page)).toHaveValue('00:06.000')
  await press(page, 'End')
  await expect(clock(page)).toHaveValue('00:59.983')
  await press(page, 'Home')
  await expect(clock(page)).toHaveValue('00:00.000')
})

test('messages say what a key did to a cut, and where the end can go', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'l', 'i', SECOND, SECOND, 'o', 'l', ']')
  const message = page.getByRole('status')
  await expect(message).toContainText('Cut 1 now ends here: 2 s became 7 s.')
  await press(page, 'l', 'i', 'j')
  await expect(message).toContainText('You are before it. Go past it, or press I to move the start here.')
  await press(page, 'l', SECOND)
  await expect(message).toContainText('Go to where it ends and press O')
})

test('a project opens again with the cut that was chosen last', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE, 'ArrowUp')
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(clock(page)).toHaveValue('00:04.000')
  await expect(page.locator('.cut.sel')).toContainText('00:04')
})

test('the first screen can import a zip, and the list counts cuts', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...THREE)
  await page.goto('./')
  await expect(page.getByRole('button', { name: /^match/ })).toContainText('3 cuts, changed today')
  const picker = page.waitForEvent('filechooser')
  await page.evaluate(() => Object.assign(window, { showOpenFilePicker: undefined }))
  await page.getByRole('button', { name: 'Import a project zip' }).click()
  await picker
})
