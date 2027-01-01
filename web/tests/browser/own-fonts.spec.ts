/** Using a font file of one's own. */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { colored, YELLOW } from './clip-view.ts'
import { cuts, openRecording, press } from './editor.ts'
import { answerWith, message, openRow, panel, plainInput, row, script, TWO_CUTS } from './effecting.ts'
import { expect, test } from './fixtures.ts'
import { FONT_FILES } from './rendering.ts'

let folder: string
let recording: string
let own: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-own-fonts-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
  own = join(folder, 'Δικό μου.ttf')
  copyFileSync(FONT_FILES.retro, own)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await plainInput(page)
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
})

const font = (page: Page) => panel(page).getByRole('button', { name: /^Font: / })
async function write(page: Page, words: string) {
  await press(page, 't')
  await page.keyboard.type(words)
  await press(page, 'Enter')
}
async function upload(page: Page, path: string) {
  await font(page).click()
  await answerWith(page, path, () => page.getByRole('menuitem', { name: 'Upload a font…' }).click())
}
async function chooseFont(page: Page, name: string) {
  await font(page).click()
  await page.getByRole('menuitemradio', { name }).click()
}
async function drop(page: Page, path: string) {
  const data = await page.evaluateHandle(({ bytes, name }) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], name, { lastModified: 1 }))
    return transfer
  }, { bytes: [...readFileSync(path)], name: basename(path) })
  await page.dispatchEvent('body', 'drop', { dataTransfer: data })
}
async function exported(page: Page): Promise<string> {
  await press(page, 'Control+s')
  const dialog = page.getByRole('dialog')
  const saving = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export zip' }).click()
  const zip = join(mkdtempSync(join(folder, 'zip-')), 'out.zip')
  await (await saving).saveAs(zip)
  return zip
}

test('a font is uploaded, drawn, kept, and goes into the zip that makes the same script', async ({ page }) => {
  await write(page, 'ΓΚΟΛ ΓΚΟΛ')
  await panel(page).getByRole('radiogroup', { name: 'Color' }).getByRole('radio', { name: 'Yellow' }).click()
  await press(page, 'p')
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(50)
  const usual = (await colored(page, YELLOW)).count
  await upload(page, own)
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await expect(message(page)).toContainText('The zip will include this font. Check that its licence lets you share it.')
  await expect.poll(async () => Math.abs((await colored(page, YELLOW)).count / usual - 1)).toBeGreaterThan(0.1)
  expect(await script(page)).toMatch(/\(text "ΓΚΟΛ ΓΚΟΛ" \[.*\] "Δικό μου\.ttf" "#ffd400"\)/)

  // It stays in the list while another one is tried, and undo and redo find it.
  await chooseFont(page, 'Comic')
  await chooseFont(page, 'Δικό μου.ttf')
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await chooseFont(page, 'Comic')
  // Quick changes of one font after another are one step.
  await press(page, 'Control+z')
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await press(page, 'Control+z')
  await expect(font(page)).toHaveAccessibleName('Font: Montserrat')
  await press(page, 'Control+Shift+z')
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')

  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await cuts(page).nth(1).click()
  await openRow(page, 'Text')
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await expect(row(page, 'Text').locator('.wrong').filter({ hasText: /\S/ })).toHaveCount(0)

  const zip = await exported(page)
  const unpacked = mkdtempSync(join(folder, 'unpacked-'))
  run('unzip', ['-q', zip, '-d', unpacked])
  expect(readFileSync(join(unpacked, 'Δικό μου.ttf')).equals(readFileSync(own))).toBe(true)
})

function bad(name: string, data: string | Buffer): string {
  const path = join(folder, name)
  writeFileSync(path, data)
  return path
}

test('files that are no use are refused with the reason, and the text keeps its font', async ({ page }) => {
  await write(page, 'Goal')
  await upload(page, bad('text.ttf', 'not a font'))
  await expect(row(page, 'Text').getByText("text.ttf is damaged or isn't a font.")).toBeVisible()
  await expect(font(page)).toHaveAccessibleName('Font: Montserrat')
  await drop(page, bad('web.woff2', Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(100)])))
  await expect(message(page)).toContainText('web.woff2 is a web font. Use a .ttf or .otf file.')
})

test('a font that is dropped goes to the open text, and needs one', async ({ page }) => {
  await drop(page, own)
  await expect(message(page)).toContainText('Open a text first, then drop the font on it.')
  await write(page, 'Goal 🎉')
  await drop(page, own)
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await expect(row(page, 'Text').getByText('The font Δικό μου.ttf has no character 🎉.')).toBeVisible()
})

/** Opens its zip again, without the font. */
async function importWithoutFont(page: Page) {
  const zip = await exported(page)
  run('zip', ['-q', '-d', zip, 'Δικό μου.ttf'])
  await page.getByTestId('file').setInputFiles(zip)
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  await cuts(page).nth(1).click()
  await expect(row(page, 'Text').locator('.note')).toContainText('Δικό μου.ttf is missing.')
}

test('a missing font can also be uploaded again from the list, with another date', async ({ page }) => {
  await write(page, 'Goal 🎉')
  await upload(page, own)
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await panel(page).getByRole('textbox', { name: 'Words' }).fill('Goal')
  await importWithoutFont(page)
  await openRow(page, 'Text')
  const again = join(mkdtempSync(join(folder, 'again-')), basename(own))
  copyFileSync(own, again)
  utimesSync(again, 1000, 1000)
  await upload(page, again)
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText('Δικό μου.ttf')
  await expect(panel(page)).not.toContainText('Not checked')
})

test('a font that is missing after an import is said, and can be chosen again', async ({ page }) => {
  await write(page, 'ΓΚΟΛ')
  await upload(page, own)
  await expect(font(page)).toHaveAccessibleName('Font: Δικό μου.ttf')
  await importWithoutFont(page)
  await press(page, 'p')
  await expect(message(page)).toContainText('Missing here: Δικό μου.ttf.')
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText("Not checked, because their fonts didn't load: texts in Δικό μου.ttf.")
  await page.getByRole('tab', { name: 'Effects' }).click()
  await answerWith(page, own, () => row(page, 'Text').getByRole('button', { name: 'Choose Δικό μου.ttf again' }).click())
  await expect(row(page, 'Text').locator('.note')).toHaveCount(0)
  await expect(message(page)).not.toContainText('Missing here')
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).not.toContainText('Not checked')
})
