/** Nothing is lost by a key press or a reload that a person didn't expect to lose it. */
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { cuts, expectSaved, openRecording, press } from './editor.ts'
import { add, answerWith, chooseWhole, effects, makePicture, makeTone, message, names, openRow, panel, plainInput,
  row, SECOND, TWO_CUTS, type } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-safety-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(({ page }) => plainInput(page))

async function twoCuts(page: Page) {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
}
const cut = (page: Page, number: number) => page.getByRole('button', { name: new RegExp(`^Cut ${number}, `) })

test('when the focused effect goes away, the next one gets the focus and the cut stays', async ({ page }) => {
  await twoCuts(page)
  for (const name of ['Slow', 'Zoom', 'Mute']) await add(page, name)
  expect(await names(page)).toEqual(['Mute', 'Slow', 'Zoom'])
  await row(page, 'Slow').getByRole('button', { name: 'Remove Slow' }).click()
  await expect(row(page, 'Zoom').locator('.t')).toBeFocused()
  // The keys of the player still work after the mouse.
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await press(page, ' ')
  await row(page, 'Zoom').getByRole('button', { name: 'Remove Zoom' }).click()
  await expect(row(page, 'Mute').locator('.t')).toBeFocused()
  await row(page, 'Mute').getByRole('button', { name: 'Remove Mute' }).click()
  await expect(panel(page).getByRole('button', { name: 'Text', exact: true })).toBeFocused()
  await press(page, 'Delete')
  await expect(message(page)).toContainText('Nothing was removed.')
  await expect(cuts(page)).toHaveCount(2)

  await add(page, 'Zoom')
  await press(page, 'Control+z')
  await expect(effects(page)).toHaveCount(0)
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(2)
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('Delete removes a cut only right after choosing or marking it', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(1)
  await press(page, 'Control+z')
  await expect(cuts(page)).toHaveCount(2)
  // Any work in the panel makes it about something else, wherever the focus ends up.
  const nothing = async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await press(page, 'Delete')
    await expect(message(page)).toContainText('Nothing was removed.')
    await expect(cuts(page)).toHaveCount(2)
  }
  await add(page, 'Slow')
  await nothing()
  await cut(page, 1).click()
  await add(page, 'Zoom')
  await cut(page, 1).click()
  await panel(page).getByRole('heading').click()
  await nothing()
  await press(page, 't')
  await page.keyboard.type('Hi')
  await press(page, 'Enter')
  await nothing()
  // Undoing work on effects is about effects, also after the cut was chosen.
  await press(page, 'ArrowDown', 'ArrowUp', 'Control+z')
  await nothing()
  // So is work on its times, whether they are taken or refused.
  await cut(page, 1).click()
  await type(page, 'Start', '00:01.5')
  await nothing()
  await cut(page, 1).click()
  await type(page, 'Start', '99:00')
  await press(page, 'Escape')
  await nothing()
  await cut(page, 1).click()
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(1)
  // Its block on the timeline is about the cut.
  await press(page, SECOND, 'i', SECOND, 'o')
  await add(page, 'Mute')
  await page.getByTestId('close-up').getByRole('button', { name: 'Cut 1', exact: true }).click()
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(1)
  // A row with the focus is what Delete is for, whatever came before.
  await add(page, 'Zoom')
  await cut(page, 1).focus()
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(0)
})

test('the tabs on the right are not about the cut either', async ({ page }) => {
  await twoCuts(page)
  for (const name of ['Script', 'Effects']) {
    await cut(page, 1).click()
    await page.getByRole('tab', { name }).click()
    await press(page, 'Delete')
    await expect(message(page)).toContainText('Nothing was removed.')
    await expect(cuts(page)).toHaveCount(2)
  }
  // With the keyboard as well, wherever the focus is afterwards.
  await cut(page, 1).click()
  await page.getByRole('tab', { name: 'Effects' }).focus()
  await press(page, 'ArrowRight')
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(2)
})

/** The project can be stored, but files can't, as when a song is larger than what is left. */
const noRoomForFiles = (page: Page) => page.addInitScript(() => {
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...all: [unknown]) {
    if (this.name === 'files') throw new DOMException('No', 'QuotaExceededError')
    return put.apply(this, all)
  }
  Object.assign(window, { showSaveFilePicker: undefined })
})

/** Closes the page as a person would. True if the browser asked first; it then stays open. */
async function asksBeforeReload(page: Page): Promise<boolean> {
  let asked = false
  page.once('dialog', (dialog) => { asked = true; void dialog.dismiss() })
  await page.evaluate(() => { setTimeout(() => location.reload()) })
  await page.waitForTimeout(700)
  page.removeAllListeners('dialog')
  return asked
}

async function exportTo(page: Page, name: string): Promise<string[]> {
  await press(page, 'Control+s')
  const saving = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  const zip = join(folder, name)
  await (await saving).saveAs(zip)
  return run('unzip', ['-Z1', zip]).toString().trim().split('\n')
}

test('a song that could not be stored is not called saved, and is not lost silently', async ({ page }) => {
  await noRoomForFiles(page)
  await twoCuts(page)
  await expectSaved(page)
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'big.wav', 1), () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await expect(page.getByTestId('saved')).toHaveText('Music or logo not saved')
  expect(await asksBeforeReload(page)).toBe(true)
  // The same on the way to another project.
  await page.getByRole('banner').getByRole('button').first().click()
  await page.getByRole('menuitem', { name: 'All projects' }).click()
  await expect(message(page)).toContainText('big.wav is not saved. Export the zip before you leave this project.')
  // Without the effect there is nothing to lose, and undo brings it back.
  await row(page, 'Music').getByRole('button', { name: 'Remove Music' }).click()
  await expectSaved(page)
  await press(page, 'Control+z')
  await expect(page.getByTestId('saved')).toHaveText('Music or logo not saved')

  expect(await exportTo(page, 'held.zip')).toContain('big.wav')
  await page.waitForTimeout(500)
  expect(await asksBeforeReload(page)).toBe(false)
})

test('a missing song or logo is marked, said before the export, and can be chosen again', async ({ page }) => {
  await noRoomForFiles(page)
  await twoCuts(page)
  await chooseWhole(page)
  const song = makeTone(folder, 'gone.wav', 1)
  const logo = makePicture(folder, 'gone.png', 'red')
  await answerWith(page, song, () => add(page, 'Music'))
  await answerWith(page, logo, () => add(page, 'Logo'))
  await expect(row(page, 'Logo')).toBeVisible()
  await exportTo(page, 'whole.zip')
  await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const all = opening.result.transaction('projects').objectStore('projects').getAll()
      all.addEventListener('success', () => {
        opening.result.close()
        resolve(all.result[0].clips[0].finish.length)
      })
    })
  }))).toBe(2)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await chooseWhole(page)
  await expect(row(page, 'Music').locator('.note')).toContainText('gone.wav is missing.')
  await expect(row(page, 'Logo').locator('.note')).toContainText('gone.png is missing.')
  await openRow(page, 'Music')
  await expect(row(page, 'Music').locator('.note')).toContainText('gone.wav is missing.')
  await expect(row(page, 'Music').locator('.t')).toHaveAccessibleDescription(/is missing/)

  await press(page, 'Control+s')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.facts')).not.toContainText('gone')
  await expect(dialog).toContainText("Missing here, so not in the zip: gone.png, gone.wav.")
  await dialog.getByRole('button', { name: 'Show the first' }).click()
  await expect(row(page, 'Logo').locator('.t')).toHaveAttribute('aria-expanded', 'true')

  // The wrong kind of file is refused there, and stays marked.
  const again = (name: string) => row(page, name).getByRole('button', { name: /^Choose .* again$/ })
  await answerWith(page, song, () => again('Logo').click())
  await expect(row(page, 'Logo').locator('.note')).toContainText("gone.wav can't be used as a logo.")
  await answerWith(page, logo, () => again('Logo').click())
  await expect(row(page, 'Logo').locator('.note')).toHaveCount(0)
  // Another version of the song is welcome, as the old one is gone.
  const newer = makeTone(mkdtempSync(join(folder, 'newer-')), 'gone.wav', 2)
  await answerWith(page, newer, () => again('Music').click())
  await expect(row(page, 'Music').locator('.note')).toHaveCount(0)
  expect(await exportTo(page, 'back.zip')).toEqual(expect.arrayContaining(['gone.wav', 'gone.png']))
})

/** As after the browser cleared its files, but not the projects. */
async function loseFiles(page: Page): Promise<void> {
  await expectSaved(page)
  await page.evaluate(() => new Promise((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const change = opening.result.transaction('files', 'readwrite')
      change.objectStore('files').clear()
      change.addEventListener('complete', () => { opening.result.close(); resolve(null) })
    })
  }))
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await chooseWhole(page)
}

for (const { name, first, other, make } of [
  { name: 'Music', first: 'song.wav', other: 'beat.wav',
    make: (at: string, file: string) => makeTone(at, file, file === 'song.wav' ? 1 : 2) },
  { name: 'Logo', first: 'badge.png', other: 'crest.png',
    make: (at: string, file: string) => makePicture(at, file, file === 'badge.png' ? 'red' : 'blue') },
]) {
  test(`another file for a missing one can be undone: ${name}`, async ({ page }) => {
    await page.addInitScript(() => { Object.assign(window, { showSaveFilePicker: undefined }) })
    const at = mkdtempSync(join(folder, 'other-'))
    const [was, now] = [make(at, first), make(at, other)]
    // The same name, but another file.
    const newer = join(mkdtempSync(join(folder, 'renamed-')), first)
    copyFileSync(now, newer)
    await twoCuts(page)
    await chooseWhole(page)
    await answerWith(page, was, () => add(page, name))
    await expect(row(page, name)).toBeVisible()
    await page.getByRole('button', { name: /^Clip: / }).click()
    await page.getByRole('menuitem', { name: 'New clip' }).click()
    await press(page, ...TWO_CUTS)
    await chooseWhole(page)
    await answerWith(page, was, () => add(page, name))
    await expect(row(page, name)).toBeVisible()
    await loseFiles(page)
    const note = row(page, name).locator('.note')
    const again = () => row(page, name).getByRole('button', { name: /^Choose .* again$/ }).click()
    const otherClip = async () => {
      const button = page.getByRole('button', { name: /^Clip: / })
      const second = (await button.innerText()).includes('Clip 2')
      await button.click()
      await page.getByRole('menuitemradio', { name: second ? /Clip 1/ : /Clip 2/ }).click()
      await chooseWhole(page)
    }
    const inBoth = async (check: () => Promise<void>) => {
      await check()
      await otherClip()
      await check()
    }
    const isMissing = async () => {
      await expect(row(page, name)).toContainText(first)
      await expect(note).toContainText(`${first} is missing.`)
    }
    const isThere = (file: string) => async () => {
      await expect(row(page, name)).toContainText(file)
      await expect(note).toHaveCount(0)
    }
    const zipHas = async (zip: string, file: string, source: string) => {
      const list = await exportTo(page, zip)
      expect(list.filter((one) => /wav|png/.test(one))).toEqual([file])
      expect(run('unzip', ['-p', join(folder, zip), file]).equals(readFileSync(source))).toBe(true)
    }

    for (const [file, source] of [[other, now], [first, newer]] as const) {
      await inBoth(isMissing)
      await answerWith(page, source, again)
      await inBoth(isThere(file))
      await press(page, 'Control+z')
      await inBoth(isMissing)
      await press(page, 'Control+Shift+z')
      await inBoth(isThere(file))
      await zipHas(`${name}-${file}.zip`, file, source)
      await press(page, 'Control+z')
    }
    expect((await exportTo(page, `${name}-none.zip`)).filter((one) => /wav|png/.test(one))).toEqual([])

    // It stays open to name what is missing.
    await press(page, 'Escape')
    // The very same file is the one that was missing, so undoing other work keeps it.
    await answerWith(page, was, again)
    await inBoth(isThere(first))
    await zipHas(`${name}-same.zip`, first, was)
    await add(page, 'Fade out')
    await press(page, 'Control+z')
    await inBoth(isThere(first))
    await expectSaved(page)
    await page.reload()
    await page.getByTestId('file').setInputFiles(recording)
    await chooseWhole(page)
    await inBoth(isThere(first))
  })
}

test('a file that another clip uses can take the place of a missing one', async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { showSaveFilePicker: undefined }) })
  const at = mkdtempSync(join(folder, 'shared-'))
  const [song, beat] = [makeTone(at, 'song.wav', 1), makeTone(at, 'beat.wav', 2)]
  await twoCuts(page)
  await chooseWhole(page)
  await answerWith(page, beat, () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await page.getByRole('button', { name: /^Clip: / }).click()
  await page.getByRole('menuitem', { name: 'New clip' }).click()
  await press(page, ...TWO_CUTS)
  await chooseWhole(page)
  await answerWith(page, song, () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await loseFiles(page)
  const open = async (clip: RegExp) => {
    await page.getByRole('button', { name: /^Clip: / }).click()
    await page.getByRole('menuitemradio', { name: clip }).click()
    await chooseWhole(page)
  }
  await open(/Clip 2/)
  const note = row(page, 'Music').locator('.note')
  await expect(note).toContainText('song.wav is missing.')
  await answerWith(page, beat, () => row(page, 'Music').getByRole('button', { name: /^Choose .* again$/ }).click())
  await expect(row(page, 'Music')).toContainText('beat.wav')
  await expect(note).toHaveCount(0)
  // It was missing there too, and is back for both.
  await open(/Clip 1/)
  await expect(note).toHaveCount(0)
  await press(page, 'Control+z')
  await open(/Clip 2/)
  await expect(note).toContainText('song.wav is missing.')
  await press(page, 'Control+Shift+z')
  await expect(note).toHaveCount(0)
  const inside = await exportTo(page, 'shared.zip')
  expect(inside.filter((one) => one.endsWith('.wav'))).toEqual(['beat.wav'])
})
