/** Black and white, old tape, mute and volume for a part of the time, as a person does it. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { clipClock } from './clip-view.ts'
import { clock, openRecording, press } from './editor.ts'
import { add, chooseWhole, message, names, panel, plainInput, row, script, SECOND, type } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-times-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  // One cut from 1 s to 5 s, and the playhead at 3 s.
  await press(page, SECOND, 'i', SECOND, SECOND, SECOND, SECOND, 'o')
  await goTo(page, '3')
})

async function goTo(page: Page, time: string) {
  await clock(page).fill(time)
  await press(page, 'Enter')
}
const bar = (page: Page) => page.getByTestId('effect-bar')
const times = (page: Page, name: string) => row(page, name).locator('.t .num')

for (const [name, step] of [['Black and white', 'black-and-white'], ['Old tape', 'vhs'], ['Mute', 'mute'],
  ['Volume', 'volume 2']] as const) {
  test(`${name} starts at this moment, and its bar changes when`, async ({ page }) => {
    await add(page, name)
    await expect(times(page, name)).toHaveText('00:03 – 00:05')
    await expect(message(page).first()).toContainText(`${name} added from 00:03 to 00:05.`)
    expect(await script(page)).toContain(`(${step} [00:03 00:05])`)

    const { x, y, width } = (await bar(page).boundingBox())!
    await page.mouse.move(x + width - 3, y + 8)
    await page.mouse.down()
    await page.mouse.move(x + width / 2 - 3, y + 8, { steps: 6 })
    await page.mouse.up()
    await expect(times(page, name)).toHaveText('00:03 – 00:04')
    await type(page, 'Starts', '2')
    await expect(times(page, name)).toHaveText('00:02 – 00:04')
    await press(page, 'p')
    await expect(clipClock(page)).toBeVisible()
    await expect(bar(page)).toBeVisible()

    await row(page, name).getByRole('button', { name: 'Whole cut' }).click()
    await expect(times(page, name)).toHaveCount(0)
    expect(await script(page)).toContain(`(${step})`)
    await row(page, name).getByRole('button', { name: 'Only a part' }).click()
    await expect(times(page, name)).toHaveCount(1)
  })
}

test('several in one cut follow each other, and the start of a cut means all of it', async ({ page }) => {
  await add(page, 'Mute')
  // Inside its time there is one already.
  await goTo(page, '4')
  await add(page, 'Mute')
  await expect(message(page).first()).toContainText('Mute is here already.')
  expect(await names(page)).toEqual(['Mute'])
  await goTo(page, '2')
  await add(page, 'Mute')
  await expect(times(page, 'Mute')).toHaveText(['00:03 – 00:05', '00:02 – 00:03'])
  const written = await script(page)
  expect(written).toContain('(mute [00:03 00:05])')
  expect(written).toContain('(mute [00:02 00:03])')

  await goTo(page, '1')
  await add(page, 'Volume')
  await expect(message(page).first()).toContainText('Volume added to the whole cut.')
  await expect(times(page, 'Volume')).toHaveCount(0)
})

test('on the whole clip the first is for all of it, and gets a time when asked', async ({ page }) => {
  await chooseWhole(page)
  await add(page, 'Mute')
  await expect(message(page).first()).toContainText('Mute added to the whole clip.')
  await expect(times(page, 'Mute')).toHaveCount(0)
  await row(page, 'Mute').getByRole('button', { name: 'Only a part' }).click()
  // The clip's own clock: 3 s is 2 s into it.
  await expect(times(page, 'Mute')).toHaveText('00:02 – 00:04')
  await expect(panel(page)).toContainText('Removes the sound of the recording during this time.')
  await goTo(page, '2')
  await add(page, 'Mute')
  await expect(times(page, 'Mute')).toHaveText(['00:02 – 00:04', '00:01 – 00:02'])
})
