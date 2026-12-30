import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { clock, cutTimes, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-fields-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const SECOND = 'Shift+ArrowRight'

/** Clicks the close-up timeline at a moment, which it shows from 0 to 30 s. */
async function clickAt(page: Page, at: number) {
  const lane = (await page.getByTestId('close-up').boundingBox())!
  await page.mouse.click(lane.x + lane.width * at / 30, lane.y + lane.height - 6)
}

test('a typed time changes its own cut, whatever is clicked next', async ({ page }) => {
  await openRecording(page, recording)
  // Cuts 0 to 3 and 5 to 8, and the first one is chosen.
  await press(page, 'i', SECOND, SECOND, SECOND, 'o', SECOND, SECOND, 'i', SECOND, SECOND, SECOND, 'o',
    'ArrowUp')
  await page.getByLabel('Start', { exact: true }).click()
  await page.keyboard.type('00:00.5')
  await page.getByTestId('close-up').getByRole('button', { name: 'Cut 2', exact: true }).click()
  expect(await cutTimes(page)).toEqual(['00:00.5 – 00:03', '00:05 – 00:08'])
  await expect(page.locator('.cut.sel')).toContainText('00:05')
  // The list, too.
  await page.getByLabel('End', { exact: true }).click()
  await page.keyboard.type('00:07')
  await page.getByRole('button', { name: /^Cut 1, / }).click()
  expect(await cutTimes(page)).toEqual(['00:00.5 – 00:03', '00:05 – 00:07'])
})

test('a click on the timeline leaves the time box, and the jump stays', async ({ page }) => {
  await openRecording(page, recording)
  await clock(page).click()
  await clickAt(page, 6)
  await expect(clock(page)).not.toBeFocused()
  await expect(clock(page)).toHaveValue(/^00:0(5\.9|6\.0)/)
  const there = await clock(page).inputValue()
  await press(page, 'i')
  await expect(page.getByRole('status')).toContainText(`Cut starts at ${there}`)
  await page.locator('.pic:visible').click()
  await page.locator('.pic:visible').click()
  expect(Number((await clock(page).inputValue()).split(':')[1])).toBeGreaterThan(5.9)
})

test('leaving a time box without typing changes nothing', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, SECOND, 'i', SECOND, 'o')
  await page.getByLabel('Start', { exact: true }).click()
  await press(page, 'Enter')
  await expect(page.getByRole('button', { name: 'Undo', exact: true }).first()).toBeEnabled()
  expect(await cutTimes(page)).toEqual(['00:01 – 00:02'])
  await clock(page).click()
  await page.keyboard.type('00:09')
  await clickAt(page, 4)
  await expect(clock(page)).toHaveValue(/^00:0(3\.9|4\.0)/)
})

test('Escape in a time box puts the old time back', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, SECOND, 'i', SECOND, 'o')
  const start = page.getByLabel('Start', { exact: true })
  for (const box of [start, clock(page)]) {
    const before = await box.inputValue()
    await box.click()
    await page.keyboard.type('00:00.5')
    await press(page, 'Escape')
    await expect(box).not.toBeFocused()
    await expect(box).toHaveValue(before)
  }
  expect(await cutTimes(page)).toEqual(['00:01 – 00:02'])
})
