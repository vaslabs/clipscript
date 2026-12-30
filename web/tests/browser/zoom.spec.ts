/** A zoom for a part of a cut, and music that can be found, as a person does it. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { clipClock, picture } from './clip-view.ts'
import { clock, openRecording, press } from './editor.ts'
import { add, answerWith, makeTone, message, names, openRow, panel, plainInput, row, script, SECOND } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-zoom-'))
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
const times = (page: Page) => row(page, 'Zoom').locator('.t .num')
/** Drags with the mouse, by pixels. */
async function drag(page: Page, x: number, y: number, dx: number, dy = 0) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
}

test('a zoom starts at this moment, and its bar changes when, in both views', async ({ page }) => {
  await add(page, 'Zoom')
  await expect(times(page)).toHaveText('00:03 – 00:05')
  await expect(message(page).first()).toContainText('Zoom added from 00:03 to 00:05.')
  expect(await script(page)).toContain('(zoom 2 [00:03 00:05])')

  const width = async () => (await bar(page).boundingBox())!
  const before = await width()
  const second = before.width / 2
  await drag(page, before.x + before.width - 3, before.y + 8, -second)
  await page.mouse.up()
  await expect(times(page)).toHaveText('00:03 – 00:04')
  await drag(page, before.x + second / 2, before.y + 8, -second)
  await page.mouse.up()
  await expect(times(page)).toHaveText('00:02 – 00:03')
  // Not past the cut, and each drag is one step to undo.
  const now = await width()
  await drag(page, now.x + 3, now.y + 8, -second * 9)
  await page.mouse.up()
  await expect(times(page)).toHaveText('00:01 – 00:03')
  await press(page, 'Control+z')
  await expect(times(page)).toHaveText('00:02 – 00:03')
  await press(page, 'Control+z', 'Control+z')
  await expect(times(page)).toHaveText('00:03 – 00:05')

  await press(page, 'p')
  await expect(clipClock(page)).toBeVisible()
  const inClip = await width()
  await drag(page, inClip.x + 3, inClip.y + 8, -inClip.width / 2)
  await page.mouse.up()
  await expect(times(page)).toHaveText('00:02 – 00:05')
  await expect(clipClock(page)).toHaveValue(/^00:01/)

  // A second zoom fits before the first one, and the whole cut is one click away.
  await clipClock(page).fill('0')
  await press(page, 'Enter')
  await add(page, 'Zoom')
  expect(await names(page)).toEqual(['Zoom', 'Zoom'])
  await expect(times(page)).toHaveText(['00:02 – 00:05', '00:01 – 00:02'])
  await row(page, 'Zoom').getByRole('button', { name: 'Whole cut' }).click()
  await expect(times(page)).toHaveCount(1)
})

test('dragging the picture chooses the side, and only while the zoom is there', async ({ page }) => {
  await add(page, 'Zoom')
  await press(page, 'p')
  await expect(clipClock(page)).toBeVisible()
  await expect(picture(page)).toBeVisible()
  const box = (await picture(page).boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  // Like a photo: pulled to the right and down, its top left comes in.
  await drag(page, x, y, box.width * 0.4, box.height * 0.35)
  await expect(row(page, 'Zoom').locator('.t')).toContainText('top left')
  await press(page, 'Escape')
  await page.mouse.up()
  await expect(row(page, 'Zoom').locator('.t')).toContainText('center')
  await drag(page, x, y, -box.width * 0.4)
  await page.mouse.up()
  await expect(row(page, 'Zoom').locator('.t')).toContainText('right')
  await expect(message(page).first()).toContainText('Zoom goes to the right.')
  expect(await script(page)).toContain('(zoom 2 :right [00:03 00:05])')
  await press(page, 'Control+z')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('center')

  await clipClock(page).fill('0.5')
  await press(page, 'Enter')
  await drag(page, x, y, -box.width * 0.4)
  await page.mouse.up()
  await expect(row(page, 'Zoom').locator('.t')).toContainText('center')
})

test('music can be added while a cut is chosen', async ({ page }) => {
  const group = panel(page).getByRole('group', { name: 'Add to the whole clip' })
  await expect(group.getByRole('button')).toHaveText(['Music', 'Logo', 'Fade out'])
  await answerWith(page, makeTone(folder, 'song.wav', 10), () => add(page, 'Music'))
  await expect(panel(page).getByRole('heading')).toContainText('Whole clip')
  await expect(row(page, 'Music').locator('.t')).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('button', { name: /^Cut 1, / }).click()
  await add(page, 'Fade out')
  expect(await names(page)).toEqual(['Music', 'Fade out'])
  await openRow(page, 'Music')
})
