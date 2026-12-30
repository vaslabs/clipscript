/** What the review of the finished clip found. */
import { mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { clipClock, clipNumber, colored, onPicture, picture, switchTo, YELLOW } from './clip-view.ts'
import { cuts, cutTimes, expectSaved, openRecording, press } from './editor.ts'
import { add, answerWith, chooseWhole, makePicture, makeTone, message, panel, plainInput, row, TWO_CUTS } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-clip-review-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const undoLink = (page: Page) => message(page).getByRole('button', { name: 'Undo' })
const isAt = (page: Page, name: string) =>
  expect(panel(page).getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true')

async function yellowText(page: Page) {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'ArrowUp', 't')
  await page.keyboard.type('GOAL')
  await press(page, 'Enter', 'p')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  return onPicture(page)
}

test('dropping a text where it is changes nothing and offers no Undo', async ({ page }) => {
  const { point } = await yellowText(page)
  const { x, y } = await colored(page, YELLOW)
  await press(page, 'Escape')
  await page.mouse.move(...point(x, y))
  await page.mouse.down()
  await page.mouse.move(...point(x + 0.05, y), { steps: 4 })
  await expect(page.getByTestId('targets')).toBeVisible()
  await page.mouse.up()
  await expect(row(page, 'Text').locator('.t')).toBeFocused()
  await expect(message(page)).toBeEmpty()
  await isAt(page, 'Bottom')
})

test('an Undo in a message only undoes what the message is about', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  // It ends here already.
  await press(page, ']')
  await expect(message(page)).toContainText('Cut 2 now ends here')
  await expect(undoLink(page)).toHaveCount(0)
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Original' }).click()
  await expect(undoLink(page)).toHaveCount(0)
  // Another change came after the one that it names.
  await add(page, 'Text')
  await expect(undoLink(page)).toBeVisible()
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await expect(message(page)).toContainText('Text added.')
  await expect(undoLink(page)).toHaveCount(0)
  await add(page, 'Fade out')
  await undoLink(page).click()
  await expect(row(page, 'Fade out')).toHaveCount(0)
  await expect(row(page, 'Text')).toBeVisible()
  await expect(cuts(page)).toHaveCount(2)
})

test('two quick drags are two steps to undo', async ({ page }) => {
  const { point } = await yellowText(page)
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 3 })
    await page.mouse.up()
  }
  const { x, y } = await colored(page, YELLOW)
  await drag(point(x, y), point(0.5, 0.5))
  await isAt(page, 'Center')
  await drag(point(0.5, 0.5), point(0.5, 0.1))
  await isAt(page, 'Top')
  await press(page, 'Control+z')
  await isAt(page, 'Center')
  await press(page, 'Control+z')
  await isAt(page, 'Bottom')
})

test('P during a drag gives it up', async ({ page }) => {
  const { point } = await yellowText(page)
  const { x, y } = await colored(page, YELLOW)
  await page.mouse.move(...point(x, y))
  await page.mouse.down()
  await page.mouse.move(...point(0.1, 0.1), { steps: 4 })
  await press(page, 'p')
  await page.mouse.move(...point(0.1, 0.2))
  await page.mouse.up()
  await expect(switchTo(page, 'Recording')).toHaveAttribute('aria-pressed', 'true')
  await isAt(page, 'Bottom')
  await expect(message(page)).not.toContainText('Text moved')
  await press(page, 'p')
  await expect(picture(page)).toBeVisible()
  await expect(page.getByTestId('targets')).toHaveCount(0)
})

for (const part of ['**/engine-*.js', '**/Montserrat*']) test(`if ${part} can't be loaded, it can be tried again`, async ({ page, trouble }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'ArrowUp')
  await page.route(part, (route) => route.abort())
  await press(page, 'p')
  await expect(message(page)).toContainText("The finished clip can't be shown, because a part of the editor didn't load.")
  await expect(message(page)).not.toContainText('fetch')
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(message(page)).toContainText("didn't load")
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect(message(page)).toContainText("didn't load")
  await page.unroute(part)
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => clipNumber(page)).toBe(60)
  await expect(message(page)).toBeEmpty()
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect.poll(async () => Number((await clipClock(page).inputValue()).slice(3))).toBeGreaterThan(0.3)
  // The browser reports what didn't load.
  trouble.errors.length = 0
})

test('if the page is older than the app on the server, it says to reload, and that the work is saved', async ({ page, trouble }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'ArrowUp')
  await page.route('**/engine-*.js', (route) => route.fulfill({ status: 404, body: '' }))
  await page.route('**/clipscript/', (route) => route.fulfill({ contentType: 'text/html',
    body: '<script type="module" src="/clipscript/assets/index-Newer.js"></script>' }))
  let loads = 0
  page.on('load', () => loads++)
  await press(page, 'p')
  await expect(message(page)).toContainText(
    'There is a newer version of the editor. Reload the page to see the finished clip. Your work is saved.')
  await expect(message(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await page.waitForTimeout(500)
  expect(loads).toBe(0)
  await switchTo(page, 'Recording').click()
  await press(page, 'ArrowDown')
  expect(await cutTimes(page)).toHaveLength(2)
  trouble.errors.length = 0
})

test('nothing is heard once the recording is gone', async ({ page, trouble }) => {
  await page.addInitScript(() => {
    const all: AudioContext[] = []
    const Real = AudioContext
    Object.assign(window, { all, AudioContext: class extends Real {
      constructor(options?: AudioContextOptions) { super(options); all.push(this) }
    } })
  })
  const copy = join(folder, 'copy.mkv')
  // Noise makes it too large to be in memory already.
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=40,noise=alls=60:allf=t',
    '-f', 'lavfi', '-i', 'sine=440:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', copy])
  await openRecording(page, copy)
  await press(page, 'i', ...Array.from({ length: 7 }, () => 'l'), 'o', 'p', ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  const states = () => page.evaluate(() => (window as unknown as { all: AudioContext[] }).all.map((one) => one.state))
  await expect.poll(states).toEqual(['running'])
  renameSync(copy, `${copy}.gone`)
  // Something looks at the file: it can't be read any more.
  await press(page, 'l', 'l', 'l')
  await expect(page.getByRole('heading', { name: /changed or can't be reached/ })).toBeVisible({ timeout: 20_000 })
  await expect.poll(states).not.toContain('running')
  // The file is back, and everything goes on.
  renameSync(`${copy}.gone`, copy)
  await page.getByTestId('file').setInputFiles(copy)
  await expect(cuts(page)).toHaveCount(1)
  await press(page, 'p')
  await expect(picture(page)).toBeVisible()
  await press(page, ' ')
  await expect.poll(async () => Number((await clipClock(page).inputValue()).slice(3))).toBeGreaterThan(0.3)
  await expect(message(page)).not.toContainText("can't be read")
  trouble.errors.length = 0
})

test('a logo or song that is here but broken counts as missing, and can be chosen again', async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'ArrowUp')
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'song.wav', 1), () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await answerWith(page, makePicture(folder, 'badge.png', 'red'), () => add(page, 'Logo'))
  await expect(row(page, 'Logo')).toBeVisible()
  await expectSaved(page)
  await page.evaluate(() => new Promise((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const all = opening.result.transaction('files', 'readwrite')
      all.objectStore('files').openCursor().addEventListener('success', (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
        if (!cursor) return
        const { file } = cursor.value as { file: File }
        cursor.update({ ...cursor.value, file: new File(['not what it says'], file.name) })
        cursor.continue()
      })
      all.addEventListener('complete', () => { opening.result.close(); resolve(null) })
    })
  }))
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  await press(page, 'p')
  await expect(message(page)).toContainText('Missing here: badge.png, song.wav.')
  // The rest is still shown.
  await expect.poll(() => clipNumber(page)).toBe(60)
  await message(page).getByRole('button', { name: 'Show the first' }).click()
  await expect(row(page, 'Logo')).toContainText("badge.png can't be read.")
  for (const [name, file] of [['Logo', 'badge.png'], ['Music', 'song.wav']] as const) {
    await answerWith(page, join(folder, file), () =>
      row(page, name).getByRole('button', { name: /^Choose .* again$/ }).click())
  }
  await expect.poll(async () => (await colored(page, [255, 0, 0])).count).toBeGreaterThan(500)
  await expect(message(page)).toContainText('song.wav is here again.')
  await press(page, 'Escape')
  await expect(message(page)).toBeEmpty()
})
