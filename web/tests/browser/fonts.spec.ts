/** Choosing a font for a text. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { colored, YELLOW } from './clip-view.ts'
import { cuts, openRecording, press } from './editor.ts'
import { message, openRow, panel, plainInput, row, script, TWO_CUTS } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-fonts-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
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
async function chooseFont(page: Page, name: string) {
  await font(page).click()
  await page.getByRole('menuitemradio', { name }).click()
  await expect(font(page)).toHaveAccessibleName(`Font: ${name}`)
}
const stored = (page: Page) => page.evaluate(() => new Promise<{ version: number }>((resolve) => {
  void indexedDB.databases().then(([found]) => {
    const opening = indexedDB.open(found!.name!)
    opening.addEventListener('success', () => {
      const all = opening.result.transaction('projects').objectStore('projects').getAll()
      all.addEventListener('success', () => { opening.result.close(); resolve(all.result[0]) })
    })
  })
}))

test('a font is chosen from names in their own look, and is kept', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (request) => { if (/\.(ttf|otf)$/.test(request.url())) asked.push(request.url()) })
  await write(page, 'ΓΚΟΛ!')
  await expect(font(page)).toHaveAccessibleName('Font: Montserrat')
  expect(asked.filter((one) => !one.includes('Montserrat'))).toEqual([])
  await font(page).click()
  const items = page.getByRole('menuitemradio')
  await expect(items).toHaveText(['Montserrat', 'Narrow', 'Comic', 'Classic', 'Retro'])
  await expect(items.first()).toBeFocused()
  await expect.poll(() => page.evaluate(() => [...document.fonts].map((one) => one.family.replaceAll('"', '')).toSorted()))
    .toEqual(expect.arrayContaining(['narrow', 'comic', 'classic', 'retro'].map((one) => `Studio Caption ${one}`)))
  // By keyboard.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(font(page)).toHaveAccessibleName('Font: Comic')
  await expect(font(page)).toBeFocused()
  expect(await script(page)).toMatch(/\(text "ΓΚΟΛ!" \[.*\] :comic\)/)
  await press(page, 'Control+z')
  await expect(font(page)).toHaveAccessibleName('Font: Montserrat')
  await expect.poll(async () => (await stored(page)).version).toBe(1)
  await chooseFont(page, 'Retro')
  await expect.poll(async () => (await stored(page)).version).toBe(2)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await cuts(page).nth(1).click()
  await openRow(page, 'Text')
  await expect(font(page)).toHaveAccessibleName('Font: Retro')
  await chooseFont(page, 'Montserrat')
  expect(await script(page)).toMatch(/\(text "ΓΚΟΛ!" \[.*\]\)/)
  await expect.poll(async () => (await stored(page)).version).toBe(1)
})

test('characters that only some fonts have are said at once, also after a reload', async ({ page }) => {
  // Narrow has ancient Greek.
  await write(page, 'τᾶν')
  const wrong = (text: string) => row(page, 'Text').getByText(text)
  await expect(wrong('The caption font has no character ᾶ.')).toBeVisible()
  await chooseFont(page, 'Narrow')
  await expect(wrong('has no character')).toHaveCount(0)
  await chooseFont(page, 'Comic')
  await expect(wrong('The font Comic has no character ᾶ.')).toBeVisible()
  await expect.poll(async () => (await stored(page)).version).toBe(2)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(page.getByRole('button', { name: /^Cut 2, .*A text needs a change/ })).toBeVisible()
})

test('the finished clip shows the font, and the video and the zip have it', async ({ page }) => {
  test.setTimeout(120_000)
  await write(page, 'ΓΚΟΛ ΓΚΟΛ')
  await panel(page).getByRole('radiogroup', { name: 'Color' }).getByRole('radio', { name: 'Yellow' }).click()
  await press(page, 'p')
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(50)
  const usual = (await colored(page, YELLOW)).count
  await chooseFont(page, 'Narrow')
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeLessThan(usual * 0.93)
  await expect(message(page)).toBeEmpty()

  await press(page, 'Control+s')
  const dialog = page.getByRole('dialog')
  const saving = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export zip' }).click()
  const zip = join(mkdtempSync(join(folder, 'zip-')), 'out.zip')
  await (await saving).saveAs(zip)
  const json = JSON.parse(run('unzip', ['-p', zip, 'project.json']).toString())
  expect(json.version).toBe(2)
  expect(run('unzip', ['-p', zip, '*.clj']).toString()).toContain(':narrow')
})

test("a font that doesn't load is said, no other is used for it, and it can be tried again", async ({ page, trouble }) => {
  await page.route('**/ComicRelief*', (route) => route.abort())
  await write(page, 'Goal')
  await chooseFont(page, 'Comic')
  await expect(row(page, 'Text').getByText("This font didn't load, so the text isn't checked.")).toBeVisible()
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText("Not checked, because their fonts didn't load: texts in Comic.")
  await page.getByRole('tab', { name: 'Effects' }).click()
  await press(page, 'p')
  await expect(message(page)).toContainText("The finished clip can't be shown, because a part of the editor didn't load.")
  await page.unroute('**/ComicRelief*')
  await row(page, 'Text').getByRole('button', { name: 'Try again' }).click()
  await expect(row(page, 'Text').getByText("didn't load")).toHaveCount(0)
  await expect(message(page)).not.toContainText("can't be shown")
  // The browser reports what didn't load.
  trouble.errors.length = 0
})

test("undoing a font that didn't load shows the finished clip again", async ({ page, trouble }) => {
  await page.route('**/ComicRelief*', (route) => route.abort())
  await write(page, 'Goal')
  await press(page, 'p')
  await expect(message(page)).toBeEmpty()
  await chooseFont(page, 'Comic')
  await expect(message(page)).toContainText("The finished clip can't be shown")
  await press(page, 'Control+z')
  await expect(font(page)).toHaveAccessibleName('Font: Montserrat')
  // What was undone is said for a few seconds first.
  await expect(message(page)).toBeEmpty({ timeout: 15_000 })
  trouble.errors.length = 0
})

test('the script waits for a font that is still loading', async ({ page }) => {
  let arrive: (() => void) | undefined
  const arrived = new Promise<void>((resolve) => { arrive = resolve })
  await page.route('**/ComicRelief*', async (route) => {
    await arrived
    await route.continue()
  })
  await write(page, 'Goal')
  await chooseFont(page, 'Comic')
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText('Loading the font Comic…')
  await expect(panel(page).getByRole('button', { name: 'Copy' })).toHaveCount(0)
  arrive!()
  await expect(panel(page)).toContainText(':comic')
  await expect(panel(page).getByRole('button', { name: 'Copy' })).toBeVisible()
})
