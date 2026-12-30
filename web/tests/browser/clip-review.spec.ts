/** What the review of the finished clip found. */
import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

/** Puts nonsense in the place of every file that the browser keeps. */
const breakStored = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => {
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
  await breakStored(page)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  await press(page, 'p')
  await expect(message(page)).toContainText("Can't be read: badge.png, song.wav.")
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

/** A copy with the same name and size, but nothing useful in the middle, and the whole one. */
function damagedCopy(name: string): [string, string] {
  const good = mkdtempSync(join(folder, 'good-'))
  const [damaged, whole] = [join(folder, name), join(good, name)]
  run('ffmpeg', ['-v', 'error', '-i', recording, '-c', 'copy', whole])
  const bytes = readFileSync(whole)
  bytes.fill(0, Math.round(bytes.length * 0.25), Math.round(bytes.length * 0.85))
  writeFileSync(damaged, bytes)
  return [damaged, whole]
}

async function chooseWholeOne(page: Page, whole: string) {
  await answerWith(page, whole, () => page.getByRole('button', { name: 'Choose another file' }).click())
  await expect(page.getByRole('heading', { name: 'Is this the same recording?' })).toBeVisible()
  await page.getByRole('button', { name: 'Use this one anyway' }).click()
}

test('another file can take the place of a recording that is damaged inside', async ({ page, trouble }) => {
  await plainInput(page)
  const [damaged, whole] = damagedCopy('game.mp4')
  await openRecording(page, damaged)
  await press(page, 'i', 'Shift+ArrowRight', 'o')
  // The player itself never gets to the damage.
  await panel(page).getByLabel('End', { exact: true }).fill('00:08')
  await press(page, 'Enter', 'p')
  await clipClock(page).fill('5')
  await press(page, 'Enter')
  await expect(message(page)).toContainText("game.mp4 can't be read here, so the picture stopped.", { timeout: 20_000 })
  await chooseWholeOne(page, whole)
  await expect(cuts(page)).toHaveCount(1)
  await press(page, 'p')
  await clipClock(page).fill('5')
  await press(page, 'Enter')
  await expect.poll(() => clipNumber(page)).toBe(300)
  await expect(message(page)).not.toContainText("can't be read")
  trouble.errors.length = 0
})

test('also if the player gave up on it', async ({ page, trouble }) => {
  await plainInput(page)
  const [damaged, whole] = damagedCopy('final.mp4')
  await openRecording(page, damaged)
  await press(page, ...TWO_CUTS)
  await expect(page.getByRole('heading', { name: 'The browser stopped playing final.mp4' }))
    .toBeVisible({ timeout: 20_000 })
  // As if this browser had kept the damaged one, such as from a zip.
  await page.evaluate(async (bytes) => {
    const file = new File([new Uint8Array(bytes)], 'final.mp4')
    await new Promise((resolve) => {
      const opening = indexedDB.open('clipscript-studio')
      opening.addEventListener('success', () => {
        const all = opening.result.transaction(['projects', 'files'], 'readwrite')
        all.objectStore('projects').getAll().addEventListener('success', (event) => {
          const [{ id, media }] = (event.target as IDBRequest<{ id: string; media: { id: string }[] }[]>).result as
            [{ id: string; media: [{ id: string }] }]
          all.objectStore('files').put({ mediaId: media[0].id, projectId: id, file })
        })
        all.addEventListener('complete', () => { opening.result.close(); resolve(null) })
      })
    })
  }, [1, 2, 3])
  await chooseWholeOne(page, whole)
  await expect(page.getByRole('button', { name: 'Start cut' })).toBeVisible()
  await expectSaved(page)
  // The next time, it asks, rather than taking the damaged one again.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Choose final.mp4' })).toBeVisible()
  trouble.errors.length = 0
})

test('a file with the same name but another size is the same song again', async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await chooseWhole(page)
  const song = makeTone(folder, 'tune.wav', 1)
  await answerWith(page, song, () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await expectSaved(page)
  await page.evaluate(() => new Promise((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const all = opening.result.transaction('files', 'readwrite')
      all.objectStore('files').clear()
      all.addEventListener('complete', () => { opening.result.close(); resolve(null) })
    })
  }))
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  copyFileSync(makeTone(folder, 'longer.wav', 2), song)
  await chooseWhole(page)
  await answerWith(page, song, () => row(page, 'Music').getByRole('button', { name: /^Choose .* again$/ }).click())
  await expect(message(page)).toContainText('tune.wav is here again.')
  await expect(message(page)).not.toContainText('takes the place')
})

test('a message covers a standing warning only for a moment', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'ArrowUp', 'p', 't')
  await page.keyboard.type('Party 🎉')
  await press(page, 'Enter', 'Escape')
  const warning = 'the caption font has no character 🎉'
  await expect(message(page)).toContainText(warning)
  await add(page, 'Zoom')
  await expect(message(page)).toContainText('Zoom added to the whole cut.')
  await expect(message(page)).toContainText(warning, { timeout: 4000 })
})

const showsDamage = async (page: Page) => {
  if (!await clipClock(page).isVisible()) await press(page, 'p')
  await clipClock(page).fill('5')
  await press(page, 'Enter')
  await expect(message(page)).toContainText("can't be read here, so the picture stopped.", { timeout: 20_000 })
}

test('the old file can be kept, whatever is wrong with the other one', async ({ page, trouble }) => {
  await plainInput(page)
  const [damaged, whole] = damagedCopy('keep.mp4')
  const [short, unknown] = [join(folder, 'short.mkv'), join(folder, 'unknown.mkv')]
  makeRecording(short, 2)
  run('ffmpeg', ['-v', 'error', '-i', short, '-c:v', 'mpeg4', '-an', unknown])
  await openRecording(page, damaged)
  await press(page, 'i', 'Shift+ArrowRight', 'o')
  await panel(page).getByLabel('End', { exact: true }).fill('00:08')
  await press(page, 'Enter')
  await showsDamage(page)
  const another = () => page.getByRole('button', { name: 'Choose another file' }).click()
  const keep = async () => {
    await page.getByRole('button', { name: 'Keep the old file' }).click()
    await expect(cuts(page)).toHaveCount(1)
    await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible()
  }
  await answerWith(page, whole, another)
  await expect(page.getByRole('heading', { name: 'Is this the same recording?' })).toBeVisible()
  // It is only remembered where it is, or not at all.
  await expect(page.getByText('The copy in this browser will be removed.')).toHaveCount(0)
  await keep()

  await showsDamage(page)
  await answerWith(page, unknown, another)
  await expect(page.getByRole('heading', { name: 'Is this the same recording?' })).toHaveCount(0)
  await keep()

  await showsDamage(page)
  await answerWith(page, short, another)
  await page.getByRole('button', { name: 'Use this one anyway' }).click()
  await expect(page.getByRole('heading', { name: "This file doesn't fit your cuts" })).toBeVisible()
  await keep()
  await showsDamage(page)
  trouble.errors.length = 0
})

test('it says when the copy in this browser will be removed', async ({ page, trouble }) => {
  await plainInput(page)
  await page.addInitScript(() => Object.assign(window, { showSaveFilePicker: undefined }))
  const [damaged, whole] = damagedCopy('inside.mp4')
  await openRecording(page, damaged)
  await press(page, 'i', 'Shift+ArrowRight', 'o')
  await panel(page).getByLabel('End', { exact: true }).fill('00:08')
  await press(page, 'Enter', 'Control+s')
  await page.getByLabel(/^Include inside.mp4/).check()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  const zip = join(folder, 'inside.zip')
  await (await download).saveAs(zip)
  const before = page.url()
  await page.getByTestId('file').setInputFiles(zip)
  await page.getByRole('button', { name: 'Import' }).click()
  await expect.poll(() => page.url()).not.toBe(before)
  await expect(cuts(page)).toHaveCount(1)
  await showsDamage(page)
  await answerWith(page, whole, () => page.getByRole('button', { name: 'Choose another file' }).click())
  await expect(page.getByText('The copy in this browser will be removed.')).toBeVisible()
  // All of it fits in its box.
  expect(await page.locator('.card').evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0)
  await page.getByRole('button', { name: 'Use this one anyway' }).click()
  await expect(cuts(page)).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Choose inside.mp4' })).toBeVisible()
  trouble.errors.length = 0
})

test('both dialogs say which song or logo can\'t be read', async ({ page }) => {
  await plainInput(page)
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'beat.wav', 1), () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await answerWith(page, makePicture(folder, 'crest.png', 'red'), () => add(page, 'Logo'))
  await expect(row(page, 'Logo')).toBeVisible()
  await expectSaved(page)
  await breakStored(page)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  const dialog = page.getByRole('dialog')
  await press(page, 'Control+s')
  await expect(dialog).toContainText("Can't be read: beat.wav, crest.png.")
  await expect(dialog.locator('.facts')).not.toContainText('beat.wav')
  await press(page, 'Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('banner').getByRole('button', { name: 'Save video' }).click()
  await expect(dialog).toContainText("Can't be read: beat.wav, crest.png.")
  await dialog.getByRole('button', { name: 'Show the first' }).click()
  await expect(dialog).toHaveCount(0)
})
