/** Keeping one table of three, as a person does it. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { run } from '../media.ts'
import { colored, picture } from './clip-view.ts'
import { clock, expectSaved, openRecording, press } from './editor.ts'
import { add, chooseWhole, message, names, openRow, panel, plainInput, row, script, TWO_CUTS, type } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
const RED: [number, number, number] = [230, 0, 0]
const GREEN: [number, number, number] = [0, 200, 0]
const BLUE: [number, number, number] = [0, 0, 230]
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-crop-'))
  recording = join(folder, 'tables.mp4')
  // Three tables side by side, above a taskbar.
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=0x202020:s=1920x1080:r=30:d=12', '-f', 'lavfi', '-i', 'sine=d=12',
    '-vf', ['0xe60000', '0x00c800', '0x0000e6'].map((color, i) =>
      `drawbox=x=${i * 640}:y=0:w=640:h=1036:c=${color}:t=fill`).join(',') + ',format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', recording])
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
})

const frame = (page: Page) => page.getByTestId('crop')
const part = (page: Page) => page.getByRole('application', { name: /^Part to keep/ })
const corner = (page: Page) => page.getByRole('application', { name: /^Size of the part/ })
const size = (page: Page) => page.getByTestId('crop-size')
const undo = (page: Page) => press(page, 'Control+z')

/** Drags between two places in the picture, as shares of it. */
async function drag(page: Page, from: [number, number], to: [number, number], drop = true) {
  const { x, y, width, height } = (await frame(page).boundingBox())!
  await page.mouse.move(x + from[0] * width, y + from[1] * height)
  await page.mouse.down()
  await page.mouse.move(x + to[0] * width, y + to[1] * height, { steps: 5 })
  if (drop) await page.mouse.up()
}
const numbers = (page: Page) => Promise.all(['Left', 'Top', 'Width', 'Height'].map((name) =>
  panel(page).getByLabel(name, { exact: true }).inputValue()))
const near = (page: Page, ...expected: number[]) => expect.poll(async () =>
  (await numbers(page)).every((one, i) => Math.abs(parseFloat(one) - expected[i]!) < 1), { message: expected.join() }).toBe(true)

test('one drag over a table keeps only that, and the finished clip shows it', async ({ page }) => {
  await add(page, 'Crop')
  await expect(message(page).first()).toContainText('Crop added. Drag over the part to keep.')
  await expect(size(page)).toHaveText('1920×1080')
  await drag(page, [0.335, 0.005], [0.665, 0.955])
  await near(page, 33.5, 0.5, 33, 95)
  await expect(message(page).first()).toContainText(/Cropped to \d+×\d+\. Cuts of another shape get black bars\./)

  // Inside it moves, but not out of the picture.
  await drag(page, [0.5, 0.5], [0.9, 0.5])
  await near(page, 67, 0.5, 33, 95)
  await undo(page)
  await near(page, 33.5, 0.5, 33, 95)
  await drag(page, [0.335, 0.5], [0.4, 0.5])
  await near(page, 40, 0.5, 26.5, 95)
  await undo(page)
  // Escape gives a drag up.
  await drag(page, [0.665, 0.955], [0.8, 0.6], false)
  await near(page, 33.5, 0.5, 46.5, 59.5)
  await press(page, 'Escape')
  await page.mouse.up()
  await near(page, 33.5, 0.5, 33, 95)

  await drag(page, [0.5, 0.5], [0.1, 0.5])
  await near(page, 0, 0.5, 33, 95)
  await message(page).getByRole('button', { name: 'See it in the finished clip' }).click()
  await expect(picture(page)).toBeVisible()
  await expect(frame(page)).toHaveCount(0)
  await expect.poll(async () => (await colored(page, RED)).count).toBeGreaterThan(1000)
  expect((await colored(page, GREEN)).count).toBe(0)
})

test('the finished clip shows the frame while the crop is open, and only the part after that', async ({ page }) => {
  await add(page, 'Crop')
  await type(page, 'Left', '66.7')
  await type(page, 'Height', '95')
  await panel(page).getByRole('button', { name: 'Crop all cuts the same' }).click()
  await expect(size(page)).toHaveText('640×1026')
  await press(page, 'p')
  await expect(frame(page)).toBeVisible()
  await expect.poll(async () => (await colored(page, RED)).count).toBeGreaterThan(1000)
  await drag(page, [0.8, 0.5], [0.1, 0.5])
  await near(page, 0, 0, 33.3, 95)
  await expect.poll(async () => (await colored(page, BLUE)).count).toBeGreaterThan(1000)
  await panel(page).getByRole('button', { name: 'Done' }).click()
  await expect(frame(page)).toHaveCount(0)
  await expect.poll(async () => (await colored(page, GREEN)).count + (await colored(page, BLUE)).count).toBe(0)
  const { count, width, height } = await colored(page, RED)
  expect(count).toBeGreaterThan(width * height * 0.98)
  expect(width / height).toBeCloseTo(640 / 1026, 1)
  // Playing goes on from Space, as the focus is on the row.
  await expect(row(page, 'Crop').locator('.t')).toBeFocused()
  await row(page, 'Crop').locator('.t').click()
  await expect(frame(page)).toBeVisible()
})

test('everything works with the keyboard', async ({ page }) => {
  await add(page, 'Crop')
  await corner(page).focus()
  await press(page, 'Shift+ArrowLeft', 'Shift+ArrowLeft', 'ArrowLeft', 'Shift+ArrowUp')
  await near(page, 0, 0, 79, 90)
  await part(page).focus()
  await press(page, 'Shift+ArrowRight', 'ArrowDown', 'ArrowRight')
  await near(page, 11, 1, 79, 90)
  // The clock of the recording didn't move.
  await expect(clock(page)).toHaveValue('00:08.000')
  await press(page, 'Enter')
  await expect(frame(page)).toHaveCount(0)
  await expect(row(page, 'Crop').locator('.t')).toBeFocused()
  await press(page, 'Enter')
  await part(page).focus()
  await press(page, 'Delete')
  expect(await names(page)).toEqual([])
})

test('a shape stays, and trying others does not shrink the part', async ({ page }) => {
  await add(page, 'Crop')
  const shape = (name: string) => panel(page).getByRole('radio', { name, exact: true })
  for (const [name, expected] of [['9:16', '608×1080'], ['16:9', '1920×1080'], ['4:5', '864×1080'], ['1:1', '1080×1080']] as const) {
    await shape(name).click()
    await expect(size(page)).toHaveText(expected)
  }
  await drag(page, [(420 + 1080 - 4) / 1920, 1 - 4 / 1080], [0.5, 0.9])
  await expect(size(page)).not.toHaveText('1080×1080')
  const [width, height] = (await size(page).textContent())!.split('×')
  expect(width).toBe(height)
  await expect(shape('1:1')).toHaveAttribute('aria-checked', 'true')
  await panel(page).getByRole('button', { name: 'Whole picture' }).click()
  await expect(size(page)).toHaveText('1920×1080')
  await expect(shape('Free')).toHaveAttribute('aria-checked', 'true')
})

test('wrong numbers say why', async ({ page }) => {
  await add(page, 'Crop')
  await type(page, 'Width', '1')
  await expect(panel(page).getByRole('alert').filter({ hasText: 'Width goes from 3.4% to 100%.' })).toBeVisible()
  await expect(size(page)).toHaveText('1920×1080')
})

test('one click gives all cuts the same crop', async ({ page }) => {
  await add(page, 'Crop')
  await expect(panel(page).getByText(/black bars/)).toHaveCount(0)
  await type(page, 'Width', '33.3')
  await expect(panel(page).getByText(/The first cut sets the shape/)).toBeVisible()
  await panel(page).getByRole('button', { name: 'Crop all cuts the same' }).click()
  await expect(message(page).first()).toContainText('Every cut now has the same crop.')
  await expect(panel(page).getByText(/black bars/)).toHaveCount(0)
  expect((await script(page)).match(/\(crop 0 0 0\.333 1\)/g)).toHaveLength(2)
  await undo(page)
  await expect(panel(page).getByText(/black bars/)).toBeVisible()
})

test('the whole clip can be cropped, and after a zoom the frame is in the finished clip', async ({ page }) => {
  await chooseWhole(page)
  await add(page, 'Crop')
  await expect(frame(page)).toBeVisible()
  await add(page, 'Crop')
  await expect(message(page).first()).toContainText('Crop is here already.')
  await type(page, 'Height', '95.9')
  await page.getByRole('button', { name: /^Cut 1, / }).click()
  await add(page, 'Zoom')
  await chooseWhole(page)
  await openRow(page, 'Crop')
  await expect(frame(page)).toHaveCount(0)
  await panel(page).getByRole('button', { name: 'Show it' }).click()
  await expect(frame(page)).toBeVisible()
})

const vertical = (page: Page) => panel(page).getByRole('radio', { name: 'Vertical', exact: true })

test('a cropped clip made vertical still shows the same table', async ({ page }) => {
  await chooseWhole(page)
  await add(page, 'Crop')
  await type(page, 'Width', '33.3')
  await type(page, 'Height', '95')
  await vertical(page).click()
  await expect(message(page).first()).toContainText('Every cut is now vertical. Each now has the crop too.')
  expect(await names(page)).toEqual([])
  expect((await script(page)).match(/\(crop 0 0 0\.333 0\.95\)\s+\(vertical\)/g)).toHaveLength(2)
  await press(page, 'p')
  await expect(picture(page)).toBeVisible()
  await expect.poll(async () => {
    const { count, width, height } = await colored(page, RED)
    return count > width * height * 0.98 && Math.abs(width / height - 9 / 16) < 0.02
  }).toBe(true)
  await undo(page)
  expect(await names(page)).toEqual(['Crop'])
  await expect(panel(page).getByRole('radio', { name: 'Original', exact: true }).first()).toHaveAttribute('aria-checked', 'true')
})

test('a crop of a vertical clip says that it is no longer vertical, and one click helps', async ({ page }) => {
  await chooseWhole(page)
  await vertical(page).click()
  await add(page, 'Crop')
  await expect(row(page, 'Crop').locator('.note')).toHaveCount(0)
  await type(page, 'Height', '50')
  await expect(row(page, 'Crop').locator('.note')).toContainText('Crop comes after Vertical, so the picture is no longer 9:16.')
  await expect(vertical(page)).toHaveAttribute('aria-checked', 'false')
  await panel(page).getByRole('button', { name: 'Make it vertical again' }).click()
  await expect(message(page).first()).toContainText('Vertical again, after the crop.')
  await expect(row(page, 'Crop').locator('.note')).toHaveCount(0)
  expect(await names(page)).toEqual(['Crop', 'Vertical'])
  await expect(vertical(page)).toHaveAttribute('aria-checked', 'true')
  // The part was chosen on the vertical picture.
  await panel(page).getByRole('radio', { name: 'Original', exact: true }).first().click()
  await expect(message(page).first()).toContainText('The crop may now keep another part, so look at it.')
})

test('a crop just added to one cut does not offer to undo that of another', async ({ page }) => {
  await add(page, 'Crop')
  await type(page, 'Width', '33.3')
  await page.getByRole('button', { name: /^Cut 1, / }).click()
  await add(page, 'Crop')
  await panel(page).getByRole('button', { name: 'Crop all cuts the same' }).click()
  expect((await script(page)).match(/\(crop 0 0 0\.333 1\)/g)).toHaveLength(2)
})

test('a number that the shape does not allow is not left in its box', async ({ page }) => {
  await add(page, 'Crop')
  await panel(page).getByRole('radio', { name: '1:1', exact: true }).click()
  const width = panel(page).getByLabel('Width', { exact: true })
  const before = await width.inputValue()
  await type(page, 'Width', '80')
  await expect(size(page)).toHaveText('1080×1080')
  await expect(width).toHaveValue(before)
})

test('with a shape, a corner follows the mouse and the keys in any direction', async ({ page }) => {
  await add(page, 'Crop')
  await panel(page).getByRole('radio', { name: '16:9', exact: true }).click()
  await drag(page, [0.998, 0.998], [0.7, 0.998])
  await expect.poll(async () => parseFloat((await numbers(page))[2]!)).toBeLessThan(80)
  const [left, top, wide] = await numbers(page)
  expect([left, top]).toEqual(['0%', '0%'])
  await corner(page).focus()
  await press(page, 'Shift+ArrowUp')
  const now = await numbers(page)
  expect(now.slice(0, 2)).toEqual(['0%', '0%'])
  expect(parseFloat(now[2]!)).toBeCloseTo(parseFloat(wide!) - 10, 0)
})

test('it is kept after a reload, and the zip has it', async ({ page }) => {
  await add(page, 'Crop')
  await drag(page, [0.01, 0.01], [0.33, 0.95])
  const before = await size(page).textContent()
  const written = /\(crop [\d. ]+\)/.exec(await script(page))![0]
  await expectSaved(page)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
  await page.getByRole('button', { name: /^Cut 2, / }).click()
  await openRow(page, 'Crop')
  await expect(size(page)).toHaveText(before!)
  await press(page, 'Control+s')
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  const path = join(folder, 'crop.zip')
  await (await download).saveAs(path)
  expect(run('unzip', ['-p', path, '*.clj']).toString()).toContain(written)
})
