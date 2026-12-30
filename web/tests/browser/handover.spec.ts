/** Finished videos and zips go to the downloads, and never harm a file that is there or stored. */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { ownChrome } from './chrome.ts'
import { cuts, expectSaved, openRecording, press } from './editor.ts'
import { add, answerWith, chooseWhole, makeTone, message, plainInput, row, TWO_CUTS } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-handover-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true, maxRetries: 5 }))

const dialog = (page: Page) => page.getByRole('dialog')
const saveButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Save video' })
const go = (page: Page) => dialog(page).getByRole('button', { name: 'Save video' })
const ready = (page: Page) =>
  expect(dialog(page).getByRole('heading')).toHaveText('The video is ready', { timeout: 40_000 })
/** Every file in the browser's own storage, with its folder and size. */
const inStorage = (page: Page) => page.evaluate(async () => {
  type Folder = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> }
  const all: [string, number][] = []
  const look = async (place: Folder, path: string) => {
    for await (const [name, one] of place.entries()) {
      if (one.kind === 'directory') await look(one as Folder, `${path}${name}/`)
      else all.push([path + name, (await (one as FileSystemFileHandle).getFile()).size])
    }
  }
  await look(await navigator.storage.getDirectory() as Folder, '')
  return all
})
const drafts = async (page: Page) => (await inStorage(page)).filter(([name]) => name.startsWith('clipscript-finished/'))
const stored = (page: Page) => page.evaluate(() => new Promise<[string, string][]>((resolve) => {
  const opening = indexedDB.open('clipscript-studio')
  opening.addEventListener('success', () => {
    const asked = opening.result.transaction('files').objectStore('files').getAll()
    asked.addEventListener('success', async () => {
      opening.result.close()
      const found = asked.result as { mediaId: string; file?: Blob }[]
      resolve(await Promise.all(found.map(async ({ mediaId, file }): Promise<[string, string]> => {
        const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', await file!.arrayBuffer()))
        return [mediaId, sum.join()]
      })))
    })
  })
}))
async function twoCuts(page: Page) {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
}
/** The page's clock is so many minutes ahead from the next load on. */
const later = (page: Page, minutes: number) => page.addInitScript((ahead) => {
  const real = Date.now
  Date.now = () => real() + ahead
}, minutes * 60_000)

test('what is in the download folder stays, whatever happens', async ({ baseURL }) => {
  const own = mkdtempSync(join(folder, 'own-'))
  const downloads = join(own, 'downloads')
  mkdirSync(downloads)
  // The recording itself, under the names that the video and the zip will get.
  const [video, zip] = [join(downloads, 'match-Clip-1.mp4'), join(downloads, 'match.zip')]
  copyFileSync(recording, video)
  copyFileSync(recording, zip)
  const before = readFileSync(recording)
  const same = () => {
    expect(readFileSync(video).equals(before)).toBe(true)
    expect(readFileSync(zip).equals(before)).toBe(true)
  }
  const names = () => readdirSync(downloads).toSorted()
  await ownChrome(own, downloads, async (page) => {
    await page.goto(baseURL!)
    await page.getByTestId('file').setInputFiles(recording)
    await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
    await press(page, ...TWO_CUTS)
    await expect(cuts(page)).toHaveCount(2)
    // Stopped.
    await saveButton(page).click()
    await go(page).click()
    await expect(dialog(page)).toContainText(/[1-9]\d*%/)
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(message(page)).toContainText('Stopped. No video was saved.')
    same()
    // Failed.
    await page.evaluate(() => {
      const { prototype } = FileSystemFileHandle
      const real = prototype.createWritable
      prototype.createWritable = () => {
        prototype.createWritable = real
        return Promise.reject(new DOMException('full', 'QuotaExceededError'))
      }
    })
    await saveButton(page).click()
    await go(page).click()
    await expect(dialog(page).getByRole('heading')).toHaveText("The video wasn't saved", { timeout: 40_000 })
    await dialog(page).getByRole('button', { name: 'Try again' }).click()
    // Left in the middle.
    await go(page).click()
    await expect(dialog(page)).toContainText(/[1-9]\d*%/)
    page.once('dialog', (question) => void question.accept())
    await page.reload()
    await page.getByTestId('file').setInputFiles(recording)
    await expect(cuts(page)).toHaveCount(2)
    same()
    expect(names()).toEqual(['match-Clip-1.mp4', 'match.zip'])
    // Saved, twice, and the zip.
    await saveButton(page).click()
    await go(page).click()
    await ready(page)
    await expect(dialog(page)).toContainText("match-Clip-1.mp4 is in your browser's downloads.")
    await expect.poll(names).toEqual(['match-Clip-1 (1).mp4', 'match-Clip-1.mp4', 'match.zip'])
    await dialog(page).getByRole('button', { name: 'Download again' }).click()
    await expect.poll(names).toContain('match-Clip-1 (2).mp4')
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
    await press(page, 'Control+s', 'Enter')
    await expect(message(page)).toContainText("match.zip is in your browser's downloads.")
    await expect.poll(names).toContain('match (1).zip')
    same()
    expect(run('unzip', ['-Z1', join(downloads, 'match (1).zip')]).toString()).toContain('project.json')
    expect(run('ffprobe', ['-v', 'error', join(downloads, 'match-Clip-1 (1).mp4')]).toString()).toBe('')
  })
})

test('files that were handed over are removed later, and nothing else is', async ({ page, context }) => {
  await plainInput(page)
  await twoCuts(page)
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'song.wav', 1), () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await expectSaved(page)
  // Beside it: a recording that this browser keeps, and files with names like the ones that go.
  const download = page.waitForEvent('download')
  await press(page, 'Control+s')
  await page.getByLabel(/^Include match.mkv/).check()
  await dialog(page).getByRole('button', { name: 'Export zip' }).click()
  const zip = join(folder, 'whole.zip')
  await (await download).saveAs(zip)
  const old = page.url()
  await page.getByTestId('file').setInputFiles(zip)
  await dialog(page).getByRole('button', { name: 'Import' }).click()
  await expect(page).not.toHaveURL(old)
  await expect(cuts(page)).toHaveCount(2)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const beside = await root.getDirectoryHandle('clipscript-finished-not', { create: true })
    for (const place of [root, beside]) {
      const writable = await (await place.getFileHandle('0b1c.mp4', { create: true })).createWritable()
      await writable.write('mine')
      await writable.close()
    }
  })
  const files = await stored(page)
  expect(files).toHaveLength(3)
  const others = [['0b1c.mp4', 4], ['clipscript-finished-not/0b1c.mp4', 4]]
  await saveButton(page).click()
  await go(page).click()
  await ready(page)
  // The zip and the video. Both may still be downloading.
  expect(await drafts(page)).toHaveLength(2)

  // Another tab, much later, while this one still offers "Download again".
  const second = await context.newPage()
  await later(second, 11)
  await second.goto('./')
  await expect.poll(async () => (await drafts(second)).length).toBeGreaterThan(0)
  await second.waitForTimeout(500)
  expect(await drafts(page)).toHaveLength(2)
  const again = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Download again' }).click()
  expect(await (await again).failure()).toBeNull()
  await second.close()

  // A start right after keeps them, and one much later doesn't.
  await page.reload()
  await expect(cuts(page)).toHaveCount(2)
  expect(await drafts(page)).toHaveLength(2)
  await later(page, 11)
  await page.reload()
  await expect(cuts(page)).toHaveCount(2)
  await expect.poll(() => drafts(page)).toEqual([])
  expect((await inStorage(page)).toSorted()).toEqual(others)
  expect(await stored(page)).toEqual(files)
})

test('without enough room it says so before a zip, and when it happens', async ({ page }) => {
  await twoCuts(page)
  await page.evaluate(() => {
    navigator.storage.estimate = () => Promise.resolve({ quota: 1_001_000, usage: 1_000_000 })
  })
  const words = "There isn't enough room to make the zip. Free some disk space, and try again."
  await press(page, 'Control+s')
  await page.getByLabel(/^Include match.mkv/).check()
  await dialog(page).getByRole('button', { name: 'Export zip' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText(words)
  expect(await drafts(page)).toEqual([])
  await press(page, 'Escape')
  // The size of a video is only a guess, so it can be tried.
  await saveButton(page).click()
  await expect(dialog(page)).toContainText('There may not be enough room')
  await expect(go(page)).toBeEnabled()
  await press(page, 'Escape')
  await page.evaluate(() => {
    navigator.storage.estimate = () => Promise.resolve({ quota: 1e12, usage: 0 })
    FileSystemFileHandle.prototype.createWritable = () => Promise.resolve(new WritableStream({
      write() { throw new DOMException('full', 'QuotaExceededError') } }) as FileSystemWritableFileStream)
  })
  await press(page, 'Control+s', 'Enter')
  await expect(dialog(page).getByRole('alert')).toHaveText(words)
  expect(await drafts(page)).toEqual([])
})

test('a second Enter does not start anything twice', async ({ page }) => {
  await twoCuts(page)
  let downloads = 0
  page.on('download', () => { downloads++ })
  const twice = () => page.evaluate(() => {
    const main = document.querySelector<HTMLButtonElement>('dialog .btn.main')!
    main.click()
    main.click()
  })
  await saveButton(page).click()
  await expect(go(page)).toBeFocused()
  await twice()
  await ready(page)
  await page.waitForTimeout(300)
  expect(downloads).toBe(1)
  expect(await drafts(page)).toHaveLength(1)
  await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
  await press(page, 'Control+s')
  await twice()
  await expect(message(page)).toContainText("match.zip is in your browser's downloads.")
  await page.waitForTimeout(300)
  expect(downloads).toBe(2)
  const again = page.waitForEvent('download')
  await message(page).getByRole('button', { name: 'Download again' }).click()
  expect((await again).suggestedFilename()).toBe('match.zip')
})

/** The same name and size, but with a hole in the middle. Chrome's own window, with a file that it can remember. */
async function damagedInStorage(page: Page) {
  await page.evaluate(async (all) => {
    const bytes = new Uint8Array(all)
    bytes.fill(0, Math.round(bytes.length * 0.4), Math.round(bytes.length * 0.5))
    const beside = await (await navigator.storage.getDirectory()).getDirectoryHandle('elsewhere', { create: true })
    const handle = await beside.getFileHandle('match.mkv', { create: true })
    const writable = await handle.createWritable()
    await writable.write(bytes)
    await writable.close()
    Object.assign(window, { showOpenFilePicker: async () => [handle], removeIt: () => beside.removeEntry('match.mkv') })
  }, [...readFileSync(recording)])
}

test('a file that only looks the same does not take the place of a stored recording', async ({ page, trouble }) => {
  await twoCuts(page)
  const download = page.waitForEvent('download')
  await press(page, 'Control+s')
  await page.getByLabel(/^Include match.mkv/).check()
  await dialog(page).getByRole('button', { name: 'Export zip' }).click()
  const zip = join(folder, 'inside.zip')
  await (await download).saveAs(zip)
  // Only the imported project is left, so that it is the one that goes on.
  await page.evaluate(() => { indexedDB.deleteDatabase('clipscript-studio') })
  await page.goto('about:blank')
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(zip)
  await dialog(page).getByRole('button', { name: 'Import' }).click()
  await expect(cuts(page)).toHaveCount(2)
  const good = await stored(page)
  expect(good).toHaveLength(1)

  // From the start page.
  await damagedInStorage(page)
  await page.evaluate(() => { location.hash = '' })
  await expect(page.getByRole('heading', { name: 'Cut a clip out of a long recording' })).toBeVisible()
  await page.getByRole('button', { name: 'Open a recording' }).click()
  await expect(message(page)).toContainText('Continuing match, 2 cuts.')
  await page.waitForTimeout(300)
  expect(await stored(page)).toEqual(good)

  // That one goes away, and is chosen again.
  await page.evaluate(() => (window as unknown as { removeIt(): Promise<void> }).removeIt())
  // A file this small is in memory by now, so the player is told that it failed.
  await page.locator('video').dispatchEvent('error')
  await expect(page.getByRole('heading', { name: "match.mkv changed or can't be reached" })).toBeVisible()
  await damagedInStorage(page)
  await page.getByRole('button', { name: 'Choose it again' }).click()
  await expect(cuts(page)).toHaveCount(2)
  await page.waitForTimeout(300)
  expect(await stored(page)).toEqual(good)
  trouble.errors.length = 0
})
