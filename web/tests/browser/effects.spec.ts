import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { clock, cuts, cutTimes, expectSaved, openRecording, press } from './editor.ts'
import {
  add, answerWith, chooseWhole, effects, makePicture, makeTone, message, names, openRow, panel, plainInput,
  row, script, SECOND, TWO_CUTS, type,
} from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-effects-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(({ page }) => plainInput(page))

const words = (page: Page) => panel(page).getByRole('textbox', { name: 'Words' })

async function twoCuts(page: Page) {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
}

test('T after O adds text at the start of the new cut, ready to type', async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await expect(words(page)).toBeFocused()
  await expect(message(page)).toContainText('Text added at the start of the cut.')
  // Letters are words now, not shortcuts.
  await page.keyboard.type('i o t Goal')
  await press(page, 'Enter')
  await expect(words(page)).not.toBeFocused()
  await expect(cuts(page)).toHaveCount(2)
  await expect(cuts(page).nth(1)).toContainText('“i o t Goal”')
  expect(await script(page)).toContain('(text "i o t Goal" [00:05 00:07])')
  // Back at the picture.
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('T goes where the playhead is', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 't')
  await expect(message(page)).toContainText('Mark a cut first, then add text to it.')
  await press(page, ...TWO_CUTS)

  // Inside the other cut, which is then chosen. Cut short where that cut ends.
  await clock(page).fill('0002')
  await press(page, 'Enter', 't')
  await page.keyboard.type('one')
  await expect(page.locator('.cut.sel')).toContainText('“one”')
  await expect(panel(page).getByRole('heading')).toContainText('Cut 1')
  await press(page, 'Enter')
  expect(await script(page)).toContain('(text "one" [00:02 00:03])')

  // Outside every cut: the chosen one, and it says where.
  await clock(page).fill('0010')
  await press(page, 'Enter', 't')
  await expect(message(page)).toContainText('at the start of the cut')
  await page.keyboard.type('two')
  await press(page, 'Enter')
  expect(await script(page)).toContain('(text "two" [00:01 00:03])')

  // On the whole clip: 6 s of the recording is 3 s into the clip.
  await clock(page).fill('0006')
  await press(page, 'Enter')
  await chooseWhole(page)
  await press(page, 't')
  await page.keyboard.type('all')
  await press(page, 'Enter')
  expect(await script(page)).toContain('\n    (text "all" [00:03 00:05])')
})

test('text lasts 2 s as watched, also in slow motion', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Slow')
  await expect(panel(page).getByRole('heading')).toContainText('3 s of recording, plays for 6 s')
  await clock(page).fill('0006')
  await press(page, 'Enter', 't')
  await page.keyboard.type('slow')
  await press(page, 'Enter')
  expect(await script(page)).toContain('(text "slow" [00:06 00:07])')
  await expect(row(page, 'Text')).toContainText('In the clip')
  await expect(row(page, 'Text').locator('.clipc')).toHaveText('00:04 – 00:06')
})

test('someone who only cuts sees buttons and nothing else', async ({ page }) => {
  await twoCuts(page)
  await expect(effects(page)).toHaveCount(0)
  await expect(panel(page).getByText("not yet in the player.")).toHaveCount(0)
  expect(await panel(page).locator('.chips button').allTextContents())
    .toEqual(['Text', 'Slow', 'Zoom', 'Mute', 'More'])
  await add(page, 'Zoom')
  await expect(panel(page).getByText("not yet in the player.")).toBeVisible()
})

test('every effect finds its place, and a second one of a kind is not added', async ({ page }) => {
  await twoCuts(page)
  for (const name of ['Text', 'Old tape', 'Shake', 'Zoom', 'Black and white', 'Slow', 'Mute', 'Volume',
    'Reduce noise']) await add(page, name)
  const order = ['Reduce noise', 'Volume', 'Mute', 'Slow', 'Zoom', 'Black and white', 'Shake', 'Old tape', 'Text']
  expect(await names(page)).toEqual(order)
  await expect(panel(page).locator('.note')).toHaveCount(0)
  await add(page, 'Zoom')
  await expect(message(page)).toContainText('Zoom is here already.')
  await expect(row(page, 'Zoom').getByRole('slider', { name: 'Size' })).toBeVisible()
  // After the mouse, Space belongs to the picture again.
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await press(page, ' ')
  await add(page, 'Shake')
  await expect(effects(page)).toHaveCount(10)
  await openRow(page, 'Reduce noise')
  await expect(row(page, 'Reduce noise')).toContainText('Not heard in this browser')
  // Only one is open at a time.
  await expect(panel(page).locator('.t[aria-expanded=true]')).toHaveCount(1)
})

test('a wrong order is explained and put right, all by keyboard', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Shake')
  await press(page, 't')
  await page.keyboard.type('Hi')
  await press(page, 'Enter')
  expect(await names(page)).toEqual(['Shake', 'Text'])
  await row(page, 'Shake').locator('.t').focus()
  await press(page, 'Alt+ArrowDown')
  expect(await names(page)).toEqual(['Text', 'Shake'])
  // The ring stays on it, and its cut has not moved.
  await expect(row(page, 'Shake').locator('.t')).toBeFocused()
  await expect(panel(page).getByRole('heading')).toContainText('Cut 2')
  await expect(row(page, 'Shake').locator('.note')).toContainText('Shake also moves the text above it.')
  await expect(row(page, 'Shake').locator('.t')).toHaveAccessibleDescription(/also moves the text/)

  await row(page, 'Shake').getByRole('button', { name: 'Fix the order' }).focus()
  await press(page, 'Enter')
  expect(await names(page)).toEqual(['Shake', 'Text'])
  await expect(panel(page).locator('.note')).toHaveCount(0)
  await press(page, 'Control+z')
  expect(await names(page)).toEqual(['Text', 'Shake'])
})

test('Delete on an effect removes that and not the cut', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Slow')
  await add(page, 'Zoom')
  await row(page, 'Slow').locator('.t').focus()
  await press(page, 'Delete')
  expect(await names(page)).toEqual(['Zoom'])
  await expect(row(page, 'Zoom').locator('.t')).toBeFocused()
  // Not while a slider or a choice has the keyboard, either.
  await openRow(page, 'Zoom')
  await row(page, 'Zoom').getByRole('slider').focus()
  await press(page, 'Delete')
  await row(page, 'Zoom').getByRole('radio', { name: 'Center' }).focus()
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(2)
  expect(await names(page)).toEqual(['Zoom'])
  await row(page, 'Zoom').getByRole('button', { name: 'Remove Zoom' }).click()
  await expect(effects(page)).toHaveCount(0)
  await message(page).getByRole('button', { name: 'Undo' }).click()
  expect(await names(page)).toEqual(['Zoom'])
})

test('effects move with their arrows and with the mouse', async ({ page }) => {
  await twoCuts(page)
  for (const name of ['Slow', 'Zoom', 'Black and white']) await add(page, name)
  await openRow(page, 'Slow')
  await row(page, 'Slow').getByRole('button', { name: 'Apply later' }).focus()
  await press(page, 'Enter', 'Enter')
  expect(await names(page)).toEqual(['Zoom', 'Black and white', 'Slow'])
  await row(page, 'Slow').locator('.h').dragTo(row(page, 'Zoom').locator('.h'))
  await expect.poll(() => names(page)).toEqual(['Slow', 'Zoom', 'Black and white'])
})

test('a value that cannot work is refused beside its field and not kept', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Slow')
  const slow = row(page, 'Slow')
  const typed = slow.getByLabel('Speed, typed')
  for (const [value, reason] of [['3', 'Speed goes from 0.1× to 0.99×.'],
    ['fast', 'Type a number, such as 0.5×.']] as const) {
    await type(page, 'Speed, typed', value)
    await expect(slow.getByRole('alert')).toHaveText(reason)
    await expect(typed).toHaveAttribute('aria-invalid', 'true')
    await expect(typed).toHaveAccessibleDescription(reason)
    await expect(slow.locator('.t')).toContainText('half speed')
  }
  await typed.focus()
  await press(page, 'Escape')
  await expect(typed).toHaveValue('0.5×')
  await expect(slow.getByRole('alert')).toBeHidden()
  await type(page, 'Speed, typed', '0,25')
  await expect(typed).toHaveValue('0.25×')
  await expect(slow).toContainText('Very slow parts look choppy')
  expect(await script(page)).toContain('(slow 0.25)')

  await press(page, 't')
  await page.keyboard.type('GOAL 🎉')
  const text = row(page, 'Text')
  await expect(text.getByRole('alert').first()).toHaveText('The caption font has no character 🎉.')
  await expect(text.locator('.t')).toContainText('“GOAL 🎉”')
  await press(page, 'Backspace')
  await expect(text.getByRole('alert').first()).toBeHidden()
  await press(page, 'Enter')
  await type(page, 'Starts', '00:01')
  await expect(text.getByText('The time must be inside 00:05 to 00:08.')).toBeVisible()
  await type(page, 'Starts', 'soon')
  await expect(text.getByText('Type a time like 31:09 or 31:09.5.')).toBeVisible()
  await type(page, 'Starts', '0005.5')
  await expect(text.locator('.wrong:visible')).toHaveCount(0)
  // Its old end was 00:05.5, so the end moves along.
  expect(await script(page)).toContain('(text "GOAL" [00:05.5 00:06])')

  await chooseWhole(page)
  await add(page, 'Fade out')
  await type(page, 'Length, typed', '99')
  await expect(row(page, 'Fade out').getByRole('alert')).toHaveText(/^The fade can be at most .* s here\.$/)
  expect(await script(page)).toContain('(fade-out 1s)')
})

test('text can be changed in every way', async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('Skill issue')
  await press(page, 'Enter')
  const text = row(page, 'Text')
  await text.getByRole('radio', { name: 'Top left' }).click()
  await text.getByRole('radio', { name: 'Big' }).click()
  await text.getByRole('radio', { name: 'Yellow' }).click()
  await text.getByLabel('Animation').selectOption('Bounce')
  await text.getByRole('button', { name: 'Whole cut' }).click()
  expect(await script(page)).toContain('(text "Skill issue" :top-left :bounce :big "#ffd400")')
  await text.getByRole('button', { name: 'Only a part' }).click()
  await expect(text.getByLabel('Starts')).toHaveValue('00:05')
  await text.getByLabel('Another color').fill('#12ab34')
  // Arrows go around in the groups, as they lie on screen.
  await text.getByRole('radio', { name: 'Top left' }).focus()
  await press(page, 'ArrowDown', 'ArrowRight')
  await expect(text.getByRole('radio', { name: 'Center' })).toBeFocused()
  await text.getByRole('radio', { name: 'Big' }).focus()
  await press(page, 'ArrowLeft', 'ArrowLeft')
  expect(await script(page)).toContain('(text "Skill issue" [00:05 00:07] :center :bounce :small "#12ab34")')
  await expect(clock(page)).toHaveValue('00:08.000')
})

test('a slider keeps its arrows, and the other shortcuts go on working', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Zoom')
  const slider = row(page, 'Zoom').getByRole('slider')
  await slider.focus()
  await press(page, 'ArrowRight', 'ArrowRight', 'ArrowUp')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('2.3×')
  await expect(clock(page)).toHaveValue('00:08.000')
  // Quick changes of one value are one step.
  await press(page, 'Control+z')
  await expect(row(page, 'Zoom').locator('.t')).toContainText('2×')
  await press(page, 'j')
  await expect(clock(page)).toHaveValue('00:03.000')
})

test('vertical goes into every cut before its text, and new cuts get it', async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('Hi')
  await press(page, 'Enter')
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await expect(message(page)).toContainText('Every cut is now vertical.')
  await expect(page.getByRole('button', { name: /^Whole clip, .*vertical/ })).toBeVisible()
  await panel(page).getByRole('radio', { name: 'Whole picture' }).click()
  let code = await script(page)
  expect(code.match(/\(vertical :blur\)/g)).toHaveLength(2)
  expect(code).toMatch(/\(vertical :blur\)\s+\(text "Hi"/)
  // A cut of its own way.
  await cuts(page).first().getByRole('button').first().click()
  await openRow(page, 'Vertical')
  await row(page, 'Vertical').getByRole('radio', { name: 'Fill screen' }).click()
  await row(page, 'Vertical').getByRole('radio', { name: 'Right', exact: true }).click()
  await row(page, 'Vertical').getByRole('button', { name: 'Remove Vertical' }).click()
  await chooseWhole(page)
  await expect(panel(page).getByText('Set per cut')).toBeVisible()
  await expect(panel(page).getByRole('radio', { checked: true })).toHaveCount(0)
  await clock(page).fill('0010')
  await press(page, 'Enter', 'i', SECOND, 'o')
  expect(await names(page)).toEqual(['Vertical'])
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Original' }).click()
  code = await script(page)
  expect(code).not.toContain('vertical')
})

/** The arrow keys go through the cuts and end at the whole clip. */
test('the whole clip comes after the last cut', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'ArrowDown')
  await expect(panel(page).getByRole('heading')).toContainText('Whole clip')
  await press(page, 'Delete')
  await expect(message(page)).toContainText('Choose a cut first.')
  await press(page, 'Alt+ArrowDown', 'ArrowDown')
  await expect(cuts(page)).toHaveCount(2)
  await press(page, 'ArrowUp')
  await expect(panel(page).getByRole('heading')).toContainText('Cut 2')
})

test('music and a logo can be added, changed and refused', async ({ page }) => {
  const song = makeTone(folder, 'track.wav', 3)
  const second = makeTone(folder, 'second.mp3', 4)
  const logo = makePicture(folder, 'badge.png', 'red')
  await twoCuts(page)
  await chooseWhole(page)
  await answerWith(page, song, () => add(page, 'Music'))
  await expect(row(page, 'Music').locator('.t')).toContainText('track.wav, 50%')
  await answerWith(page, logo, () => add(page, 'Logo'))
  await expect.poll(() => names(page)).toEqual(['Logo', 'Music'])
  await openRow(page, 'Music')
  const change = row(page, 'Music').getByRole('button', { name: /^Change the file/ })
  // Not a sound: said beside the file, which stays.
  await answerWith(page, logo, () => change.click())
  await expect(row(page, 'Music').getByRole('alert').first()).toContainText('No sound found in badge.png.')
  await answerWith(page, second, () => change.click())
  await expect(row(page, 'Music').locator('.t')).toContainText('second.mp3')
  // The first file is no longer used, so a new version of it is welcome.
  const newer = join(mkdtempSync(join(folder, 'newer-')), 'track.wav')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', newer])
  await answerWith(page, newer, () => add(page, 'Music'))
  await expect(effects(page)).toHaveCount(3)
  // Now it is used, so another one with its name is not.
  await answerWith(page, song, () => add(page, 'Music'))
  await expect(message(page)).toContainText('There is already a file called track.wav.')
  await expect(effects(page)).toHaveCount(3)
  const code = await script(page)
  expect(code).toContain('(logo "badge.png")')
  expect(code).toContain('(music "second.mp3" 0.5)\n    (music "track.wav" 0.5)')
  await expectSaved(page)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await chooseWhole(page)
  await expect(row(page, 'Logo').locator('.t')).toContainText('badge.png, top right')
})

test('changing your mind about a file adds nothing, and the next file is not mistaken', async ({ page }) => {
  await twoCuts(page)
  await chooseWhole(page)
  const asking = page.waitForEvent('filechooser')
  await add(page, 'Music')
  await asking
  await page.getByTestId('file').dispatchEvent('cancel')
  await expect(effects(page)).toHaveCount(0)
  // A song that is dropped on the page, or comes by itself, goes to the whole clip.
  await press(page, 'ArrowUp')
  await page.getByTestId('file').setInputFiles(makeTone(folder, 'dropped.wav', 1))
  await expect(row(page, 'Music')).toContainText('dropped.wav')
  await expect(panel(page).getByRole('heading')).toContainText('Whole clip')
})

/** Puts effects in a project the way another program could: in the zip. */
async function importWith(page: Page, cut: object[], finish: object[],
  more: { media: object[]; parts: object[] } = { media: [], parts: [] }) {
  const work = mkdtempSync(join(folder, 'import-'))
  const project = {
    format: 'clipscript-project', version: 1, id: 'p', name: 'Imported',
    createdAt: '2026-12-30T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
    media: [{ id: 'm', kind: 'recording', name: 'match.mkv', size: readFileSync(recording).length,
      lastModified: 0, width: 1920, height: 1080 }, ...more.media],
    clips: [{ id: 'c', name: 'Clip 1', finish,
      parts: [{ id: 'one', mediaId: 'm', start: 1, end: 3, effects: cut }, ...more.parts] }],
  }
  writeFileSync(join(work, 'project.json'), JSON.stringify(project))
  run('zip', ['-q', '-j', join(work, 'in.zip'), join(work, 'project.json')])
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(join(work, 'in.zip'))
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText(/Your \d cuts? (is|are) safe/)).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(1 + more.parts.length)
}
const caption = (id: string, text: string) => ({ id, type: 'text', words: text, position: 'bottom',
  animation: 'pop', size: 'default', color: '#fff' })
const plain = (id: string, mediaId: string, start: number, end: number) =>
  ({ id, mediaId, start, end, effects: [] })

test('vertical on the whole clip after text in a cut is explained and moved', async ({ page }) => {
  await importWith(page, [caption('t', 'Hi')], [{ id: 'v', type: 'vertical', fit: 'blur' }])
  await chooseWhole(page)
  await expect(row(page, 'Vertical').locator('.note'))
    .toContainText('Vertical also shrinks or crops the text in your cuts.')
  await expect(panel(page).getByRole('radio', { name: 'Vertical' })).toBeChecked()
  await row(page, 'Vertical').getByRole('button', { name: 'Fix the order' }).click()
  await expect(effects(page)).toHaveCount(0)
  expect(await script(page)).toMatch(/\(vertical :blur\)\s+\(text "Hi"\)/)
  await press(page, 'ArrowUp')
  expect(await names(page)).toEqual(['Vertical', 'Text'])
})

test('fixing the order of Vertical keeps a side that a cut has of its own', async ({ page }) => {
  await importWith(page, [{ id: 'own', type: 'vertical', fit: 'right' }, caption('t', 'Hi')],
    [{ id: 'v', type: 'vertical', fit: 'blur' }], { media: [], parts: [plain('two', 'm', 4, 6)] })
  await chooseWhole(page)
  await row(page, 'Vertical').getByRole('button', { name: 'Fix the order' }).click()
  await expect(effects(page)).toHaveCount(0)
  const code = await script(page)
  expect(code).toMatch(/\(vertical :right\)\s+\(text "Hi"\)/)
  expect(code.match(/\(vertical :blur\)/g)).toHaveLength(1)
})

test('a song that is added again is stored once', async ({ page }) => {
  const song = makeTone(folder, 'again.wav', 1)
  await twoCuts(page)
  await chooseWhole(page)
  const stored = () => page.evaluate(() => new Promise<number>((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const all = opening.result.transaction('files').objectStore('files').getAll()
      all.addEventListener('success', () => {
        opening.result.close()
        resolve(all.result.filter((one: { file?: Blob }) => one.file).length)
      })
    })
  }))
  for (let i = 0; i < 3; i++) {
    await answerWith(page, song, () => add(page, 'Music'))
    await expect(row(page, 'Music')).toContainText('again.wav')
    expect(await stored()).toBe(1)
    await row(page, 'Music').getByRole('button', { name: 'Remove Music' }).click()
    await expect(effects(page)).toHaveCount(0)
  }
  // Another one with that name is another file.
  const newer = makeTone(mkdtempSync(join(folder, 'again-')), 'again.wav', 2)
  await answerWith(page, newer, () => add(page, 'Music'))
  await expect(row(page, 'Music')).toContainText('again.wav')
  expect(await stored()).toBe(2)
})

test('with storage blocked, music and logos work until the page closes', async ({ page }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('No', 'QuotaExceededError') }
    Object.assign(window, { showSaveFilePicker: undefined })
  })
  await twoCuts(page)
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'short.wav', 1), () => add(page, 'Music'))
  await expect(message(page)).toContainText(
    "Music added. This browser couldn't keep short.wav, so it goes when this page closes.")
  await answerWith(page, makePicture(folder, 'mark.png', 'red'), () => add(page, 'Logo'))
  await expect.poll(() => names(page)).toEqual(['Logo', 'Music'])
  await press(page, 'Control+s')
  const saving = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  const zip = join(mkdtempSync(join(folder, 'blocked-')), 'out.zip')
  await (await saving).saveAs(zip)
  const inside = run('unzip', ['-l', zip]).toString()
  expect(inside).toContain('short.wav')
  expect(inside).toContain('mark.png')
})

test('a script problem leads to its effect', async ({ page }) => {
  const wide = 'W'.repeat(150)
  await importWith(page, [caption('t', wide)], [])
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await expect(message(page)).toContainText('A text in cut 1 no longer fits.')
  await expect(page.getByRole('button', { name: /^Cut 1, .*A text needs a change/ })).toBeVisible()
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText(/W…” in cut 1: the caption is too long to fit in the frame/)
  await page.getByRole('button', { name: 'Show this text' }).click()
  await expect(words(page)).toBeFocused()
  await expect(row(page, 'Text').getByText('The caption is too long to fit in the frame.')).toBeVisible()
  await page.keyboard.type('Short')
  await expect(row(page, 'Text').locator('.wrong:visible')).toHaveCount(0)
  await press(page, 'Enter')
  expect(await script(page)).toContain('(text "Short"')

  // The export says it too, and leads there as well.
  await press(page, 'Control+z')
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await press(page, 'Control+s', 'Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Show this text' }).click()
  await expect(words(page)).toBeFocused()
})

test('a cut that is too short for the frame rate is found from the script', async ({ page }) => {
  const slow = { id: 's', kind: 'recording', name: 'slow.mkv', size: 1, lastModified: 0, duration: 9,
    width: 640, height: 360, fps: [2, 1] }
  await importWith(page, [], [], { media: [slow],
    parts: [plain('two', 's', 1, 3), plain('three', 'm', 4, 4.2), plain('four', 'm', 5, 6)] })
  // The slow recording goes first, so the clip has its 2 frames a second.
  await cuts(page).nth(1).getByRole('button').first().click()
  await press(page, 'Alt+ArrowUp')
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(panel(page)).toContainText('There is no script yet. Cut 3 is too short.')
  await page.getByRole('button', { name: 'Show this cut' }).click()
  await expect(panel(page).getByRole('heading')).toContainText('Cut 3')
})

test('a second tab shows effects but changes nothing', async ({ page, context }) => {
  await twoCuts(page)
  await add(page, 'Zoom')
  await expectSaved(page)
  const other = await context.newPage()
  await other.goto(page.url())
  await other.getByTestId('file').setInputFiles(recording)
  await press(other, 'ArrowDown', 'ArrowUp')
  await expect(effects(other)).toHaveCount(1)
  await expect(panel(other).getByRole('button', { name: 'Slow' })).toHaveCount(0)
  await openRow(other, 'Zoom')
  await expect(row(other, 'Zoom').getByRole('slider')).toBeDisabled()
  await expect(row(other, 'Zoom').getByRole('button', { name: 'Remove Zoom' })).toHaveCount(0)
  await press(other, 't')
  await expect(other.getByText("so it can't be changed here")).toBeVisible()
})

test('every control has a name, and nothing sticks out of the panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await twoCuts(page)
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, `${'a long name '.repeat(8)}.wav`, 1), () => add(page, 'Music'))
  await answerWith(page, makePicture(folder, 'logo.png', 'red'), () => add(page, 'Logo'))
  for (const name of ['Fade out', 'Text']) await add(page, name)
  await press(page, 'Escape')
  const check = async () => {
    for (let i = 0; i < await effects(page).count(); i++) {
      const button = effects(page).nth(i).locator('.t')
      if (await button.getAttribute('aria-expanded') === 'false') await button.click()
      const bad = await panel(page).evaluate((element) => {
        const right = element.getBoundingClientRect().right
        return [...element.querySelectorAll('button, input, select')].filter((one) => {
          const box = one.getBoundingClientRect()
          const name = one.getAttribute('aria-label') ?? one.textContent
            ?? (one as HTMLInputElement).labels?.[0]?.textContent
          const named = name || (one as HTMLInputElement).labels?.length
          return !named || box.right > right || box.height < 24
        }).map((one) => one.outerHTML)
      })
      expect(bad).toEqual([])
    }
  }
  await check()
  await press(page, 'ArrowUp')
  for (const name of ['Text', 'Slow', 'Zoom', 'Shake', 'Volume', 'Reduce noise']) await add(page, name)
  await press(page, 'Escape')
  await check()
  expect(await cutTimes(page)).toHaveLength(2)
})
