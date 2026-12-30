/** Slow motion for a part of a cut, as a person does it. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { clipClock } from './clip-view.ts'
import { clock, openRecording, press } from './editor.ts'
import { add, message, names, plainInput, row, script, SECOND } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-slow-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  // One cut from 1 s to 5 s, and the playhead at 3 s.
  await press(page, SECOND, 'i', SECOND, SECOND, SECOND, SECOND, 'o')
  await clock(page).fill('3')
  await press(page, 'Enter')
})

const bar = (page: Page) => page.getByTestId('effect-bar')
const times = (page: Page) => row(page, 'Slow').locator('.t .num')
const cutButton = (page: Page) => page.getByTestId('clip-cuts').getByRole('button', { name: 'Cut 1' })
async function drag(page: Page, x: number, y: number, dx: number) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 6 })
  await page.mouse.up()
}

test('slow motion starts at this moment, and its bar changes when', async ({ page }) => {
  await add(page, 'Slow')
  await expect(times(page)).toHaveText('00:03 – 00:05')
  await expect(message(page).first()).toContainText('Slow added from 00:03 to 00:05.')
  expect(await script(page)).toContain('(slow 0.5 [00:03 00:05])')
  const before = (await bar(page).boundingBox())!
  await drag(page, before.x + before.width - 3, before.y + 8, -before.width / 2)
  await expect(times(page)).toHaveText('00:03 – 00:04')
  expect(await script(page)).toContain('(slow 0.5 [00:03 00:04])')

  // 2 s, then 1 s for twice as long, then 1 s.
  await press(page, 'p')
  await expect(clipClock(page)).toBeVisible()
  await expect(cutButton(page)).toHaveAttribute('title', 'Cut 1, plays for 5 s')
  const [slow, cut] = [(await bar(page).boundingBox())!, (await cutButton(page).boundingBox())!]
  expect(slow.width / cut.width).toBeCloseTo(0.4, 1)
  expect((slow.x - cut.x) / cut.width).toBeCloseTo(0.4, 1)
  await drag(page, slow.x + 3, slow.y + 8, -cut.width / 5)
  await expect(times(page)).toHaveText('00:02 – 00:04')
  await expect(cutButton(page)).toHaveAttribute('title', 'Cut 1, plays for 6 s')
  await press(page, 'Control+z')
  await expect(times(page)).toHaveText('00:03 – 00:04')
})

test('a second one fits before the first, and the whole cut is one click away', async ({ page }) => {
  await add(page, 'Slow')
  await clock(page).fill('2')
  await press(page, 'Enter')
  await add(page, 'Slow')
  expect(await names(page)).toEqual(['Slow', 'Slow'])
  await expect(times(page)).toHaveText(['00:03 – 00:05', '00:02 – 00:03'])
  await row(page, 'Slow').getByRole('button', { name: 'Whole cut' }).click()
  await expect(times(page)).toHaveCount(1)
})
