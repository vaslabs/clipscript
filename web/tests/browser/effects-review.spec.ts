/** What people tripped over when they first made a clip with effects. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { clock, cuts, openRecording, press } from './editor.ts'
import { add, chooseWhole, effects, message, names, openRow, panel, plainInput, row, script, TWO_CUTS, type }
  from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-review-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
})

const heading = (page: Page) => panel(page).getByRole('heading')
const cut = (page: Page, number: number) => page.getByRole('button', { name: new RegExp(`^Cut ${number}, `) })
const whole = (page: Page) => page.getByRole('button', { name: /^Whole clip, / })
const position = (page: Page, name: string) => row(page, 'Vertical').getByRole('radio', { name, exact: true })

/** Adds text with T at a moment of the recording. */
async function textAt(page: Page, at: string, words: string) {
  await clock(page).fill(at)
  await press(page, 'Enter', 't')
  await page.keyboard.type(words)
  await press(page, 'Enter')
}

test('Tab goes from a cut to its effects, and focus alone chooses nothing', async ({ page }) => {
  await add(page, 'Slow')
  await cut(page, 2).focus()
  const reached = () => row(page, 'Slow').locator('.t').evaluate((one) => one === document.activeElement)
  for (let i = 0; i < 40 && !await reached(); i++) {
    await press(page, 'Tab')
    await expect(heading(page)).toContainText('Cut 2')
    await expect(whole(page)).not.toBeFocused()
  }
  await expect(row(page, 'Slow').locator('.t')).toBeFocused()

  await cut(page, 1).focus()
  await expect(heading(page)).toContainText('Cut 2')
  // The arrows move both, down to the whole clip and back.
  await cut(page, 2).focus()
  await press(page, 'ArrowUp')
  await expect(cut(page, 1)).toBeFocused()
  await expect(heading(page)).toContainText('Cut 1')
  await press(page, 'ArrowDown', 'ArrowDown')
  await expect(whole(page)).toBeFocused()
  await expect(heading(page)).toContainText('Whole clip')
  await expect(page.locator('.left .pick[tabindex="0"]')).toHaveCount(1)
  // Delete is for what has the ring, chosen or not.
  await cut(page, 1).focus()
  await press(page, 'Delete')
  await expect(message(page)).toContainText('Cut 1 removed.')
  await chooseWhole(page)
  await press(page, 'ArrowUp')
  await whole(page).focus()
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(1)
})

test('after a click on an effect, Delete removes that and not the cut', async ({ page }) => {
  for (const name of ['Slow', 'Zoom', 'Mute']) await add(page, name)
  // Added by mouse and open.
  await press(page, 'Delete')
  await expect.poll(() => names(page)).toEqual(['Slow', 'Zoom'])
  await row(page, 'Slow').locator('.t').click()
  // Space still belongs to the picture, every time.
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(row(page, 'Slow').locator('.t')).toHaveAttribute('aria-expanded', 'true')
  await press(page, 'Delete')
  expect(await names(page)).toEqual(['Zoom'])
  await openRow(page, 'Zoom')
  await row(page, 'Zoom').getByRole('radio', { name: 'Left', exact: true }).click()
  await press(page, 'Delete')
  await expect(effects(page)).toHaveCount(0)
  await expect(cuts(page)).toHaveCount(2)
})

test('a slider gives the arrows back after the mouse, and keeps them after Tab', async ({ page }) => {
  await add(page, 'Zoom')
  const slider = row(page, 'Zoom').getByRole('slider')
  await slider.click()
  // It goes to 4×, so the middle is 2.5×.
  await expect(row(page, 'Zoom').locator('.t')).toContainText('2.5×')
  await expect(clock(page)).toHaveValue('00:08.000')
  await press(page, 'ArrowLeft')
  await expect(clock(page)).toHaveValue('00:07.983')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('2.5×')
  await slider.focus()
  await press(page, 'ArrowRight')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('2.6×')
  await expect(clock(page)).toHaveValue('00:07.983')
  await press(page, 'End')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('4×')
  await type(page, 'Size, typed', '9')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('9×')
  await expect(row(page, 'Zoom').getByRole('alert')).toBeHidden()
})

test('each cut keeps its side when the picture of all cuts changes', async ({ page }) => {
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await cut(page, 2).click()
  await openRow(page, 'Vertical')
  await position(page, 'Right').click()
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Whole picture' }).click()
  await expect(message(page)).toContainText('Cut 2 no longer keeps the right side.')
  expect((await script(page)).match(/\(vertical :blur\)/g)).toHaveLength(2)
  await panel(page).getByRole('radio', { name: 'Fill screen' }).click()
  await expect(message(page)).not.toContainText('no longer keeps')
  let code = await script(page)
  expect(code.match(/\(vertical :right\)/g)).toHaveLength(1)
  expect(code).not.toContain(':blur')

  // Only the cuts that differ change.
  await cut(page, 1).click()
  await openRow(page, 'Vertical')
  await row(page, 'Vertical').getByRole('radio', { name: 'Whole picture' }).click()
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Fill screen' }).click()
  code = await script(page)
  expect(code.match(/\(vertical :right\)/g)).toHaveLength(1)
  expect(code).not.toContain(':blur')
  await panel(page).getByRole('radio', { name: 'Original' }).click()
  await expect(message(page)).toContainText('Cut 2 no longer keeps the right side.')
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  expect(await script(page)).toContain('(vertical :right)')
})

test('a message says what a change of the cuts did to timed text', async ({ page }) => {
  // 5.5 s of the recording is 2.5 s into the clip.
  await chooseWhole(page)
  await textAt(page, '0005.5', 'GOAL')
  await cut(page, 1).click()
  await press(page, 'Alt+ArrowDown')
  await expect(message(page)).toContainText('Now cut 2 of 2. “GOAL” still starts at 00:02.5 in the clip.')
  await press(page, 'Control+z')
  await cut(page, 1).click()
  await textAt(page, '0001', 'Hi')
  await add(page, 'Slow')
  await expect(message(page)).toContainText(
    'Slow added to the whole cut. Its text now lasts 4 s. “GOAL” still starts at 00:02.5 in the clip.')
  await expect(message(page).getByRole('button', { name: 'Undo' })).toBeInViewport()
  await press(page, 'Control+z')
  await clock(page).fill('0002')
  await press(page, 'Enter', ']')
  await expect(message(page)).toContainText('“GOAL” still starts at 00:02.5 in the clip.')
  await press(page, 'Control+z')
  // Nothing before the text changed: nothing to say.
  await cut(page, 2).click()
  await clock(page).fill('0007.5')
  await press(page, 'Enter', ']')
  await expect(message(page)).toContainText('Cut 2 now ends here')
  await expect(message(page)).not.toContainText('GOAL')
  await cut(page, 1).click()
  await press(page, 'Delete')
  await expect(message(page)).toContainText('Cut 1 removed. “GOAL” ')
})

test('words that the caption font lacks are kept, and marked wherever they matter', async ({ page }) => {
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  const typed = 'Goal by Γιάννης, 2-1'
  await press(page, 't')
  await page.keyboard.type(typed)
  await press(page, 'Enter')
  const words = panel(page).getByRole('textbox', { name: 'Words' })
  await expect(words).toHaveValue(typed)
  await expect(row(page, 'Text').getByText('The caption font has no character Γ.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Cut 2, .*A text needs a change/ })).toBeVisible()
  // The same once the row is closed, and for a text on the whole clip.
  await row(page, 'Text').locator('.t').click()
  await expect(row(page, 'Text').locator('.note')).toHaveText('The caption font has no character Γ.')
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText(`“${typed}” in cut 2: the caption font has no character Γ.`)
  await page.getByRole('tab', { name: 'Effects' }).click()

  // Said before the export and after it.
  await press(page, 'Control+s')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`“${typed}” in cut 2: the caption font has no character Γ.`)
  await expect(dialog).not.toContainText('with its script')
  const saving = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export zip' }).click()
  const zip = join(mkdtempSync(join(folder, 'zip-')), 'out.zip')
  await (await saving).saveAs(zip)
  expect(run('unzip', ['-p', zip, 'project.json']).toString()).toContain(typed)
  await expect(dialog).toContainText(`“${typed}” in cut 2: the caption font has no character Γ.`)
  await dialog.getByRole('button', { name: 'Show this text' }).click()
  await expect(words).toBeFocused()
  await page.keyboard.type('Goal by Yannis')
  await press(page, 'Enter')
  expect(await script(page)).toContain('(text "Goal by Yannis"')

  await chooseWhole(page)
  await add(page, 'Text')
  await page.keyboard.type('Γκολ')
  await press(page, 'Enter')
  await expect(page.getByRole('button', { name: /^Whole clip, .*A text needs a change/ })).toBeVisible()
  // The rest of such a text can still be changed.
  await row(page, 'Text').getByRole('radio', { name: 'Big' }).click()
  await expect(row(page, 'Text').getByRole('radio', { name: 'Big' })).toBeChecked()
  // It is not about the shape.
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await expect(message(page)).toContainText('Every cut is now vertical.')
  await expect(message(page)).not.toContainText('no longer fits')
})

test('keys in the panel never touch the cut', async ({ page }) => {
  for (const name of ['Slow', 'Zoom']) await add(page, name)
  await row(page, 'Zoom').getByRole('slider').focus()
  await press(page, 'Alt+ArrowUp')
  expect(await names(page)).toEqual(['Zoom', 'Slow'])
  await expect(heading(page)).toContainText('Cut 2')
  await expect(row(page, 'Zoom').locator('.t')).toBeFocused()
  // Removed by keyboard down to nothing, and once more.
  await press(page, 'Delete', 'Delete')
  await expect(effects(page)).toHaveCount(0)
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(2)
  await expect(message(page)).toContainText('Nothing was removed.')
  await press(page, 'Alt+ArrowUp')
  await expect(heading(page)).toContainText('Cut 2')
  // After typing, the text is still what the keys are about.
  await press(page, 't')
  await page.keyboard.type('Hi')
  await press(page, 'Enter', 'Delete')
  await expect(effects(page)).toHaveCount(0)
  await expect(cuts(page)).toHaveCount(2)
})

test('text for the whole clip lasts all of it, and the row shows other times', async ({ page }) => {
  await chooseWhole(page)
  await add(page, 'Text')
  await page.keyboard.type('Always')
  await press(page, 'Enter')
  await expect(message(page)).not.toContainText('at the start')
  expect(await script(page)).toContain('(text "Always")')
  await expect(row(page, 'Text').locator('.t')).toHaveAccessibleName('Text, “Always”')
  await row(page, 'Text').getByRole('button', { name: 'Remove Text' }).click()
  await textAt(page, '0006', 'A long line that leaves no room for anything else at all')
  await expect(row(page, 'Text').locator('.t')).toHaveAccessibleName(/all”, 00:03 to 00:05$/)
  await expect(row(page, 'Text').locator('.t').getByText('00:03 – 00:05')).toBeInViewport({ ratio: 1 })
})

test('text without words is marked, and the export says it is left out', async ({ page }) => {
  await press(page, 't', 'Enter')
  const words = row(page, 'Text').locator('.t').getByText('no words yet')
  await expect(words).toHaveCSS('color', 'rgb(242, 184, 75)')
  await press(page, 'Control+s')
  await expect(page.getByRole('dialog')).toContainText('1 text has no words and is left out.')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await textAt(page, '0006', 'Hi')
  await press(page, 't', 'Enter', 'Control+s')
  await expect(page.getByRole('dialog')).toContainText('2 texts have no words and are left out.')
})

test('the buttons for the whole clip fit on one line at 1280 px', async ({ page }) => {
  await chooseWhole(page)
  const tops = await panel(page).locator('.chips button').evaluateAll((all) =>
    all.map((one) => one.getBoundingClientRect().top))
  expect(tops).toHaveLength(5)
  expect(new Set(tops).size).toBe(1)
})
