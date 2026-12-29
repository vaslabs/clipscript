import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { cuts, cutTimes, expectSaved, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-saving-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 6)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const SECOND = 'Shift+ArrowRight'
const TWO_CUTS = [SECOND, 'i', SECOND, 'o', 'i', SECOND, 'o']
const TIMES = ['00:01 – 00:02', '00:02 – 00:03']

/** Chrome's picker can't be clicked by a test, so it answers with a file made in the page. */
async function answerPicker(page: Page) {
  const bytes = readFileSync(recording).toString('base64')
  await page.goto('./')
  await page.evaluate(async (data) => {
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle('match.mkv', { create: true })
    const file = await handle.createWritable()
    await file.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))
    await file.close()
    Object.assign(window, { showOpenFilePicker: async () => [handle] })
  }, bytes)
}

/** Changes fields of the stored project, behind the app's back. */
async function store(page: Page, changes: object) {
  await page.evaluate(async (fields) => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- it runs inside the page
    const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      request.addEventListener('success', () => resolve(request.result))
      request.addEventListener('error', () => reject(request.error))
    })
    const db = await done(indexedDB.open('clipscript-studio'))
    const projects = db.transaction('projects', 'readwrite').objectStore('projects')
    const project = await done(projects.get(location.hash.slice(1)))
    await done(projects.put({ ...project, ...fields }))
    db.close()
  }, changes)
}

test('a reload brings everything back by itself when Chrome remembers the file', async ({ page }) => {
  await answerPicker(page)
  await page.getByRole('button', { name: 'Open a recording' }).click()
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await page.reload()
  await expect(cuts(page)).toHaveCount(2)
  expect(await cutTimes(page)).toEqual(TIMES)
})

test('one click allows the file again', async ({ page }) => {
  await answerPicker(page)
  await page.getByRole('button', { name: 'Open a recording' }).click()
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
  await press(page, ...TWO_CUTS)
  await page.addInitScript(() => {
    let state = 'prompt'
    Object.assign(FileSystemFileHandle.prototype, {
      queryPermission: async () => state, requestPermission: async () => (state = 'granted'),
    })
  })
  await expectSaved(page)
  await page.reload()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.getByRole('button', { name: 'Allow match.mkv' }).click()
  await expect(cuts(page)).toHaveCount(2)
})

test('a reload straight after a change keeps the change', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await page.reload()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  expect(await cutTimes(page)).toEqual(TIMES)
})

test('opening the same recording again goes on with its project', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await openRecording(page, recording)
  await expect(cuts(page)).toHaveCount(2)
  await page.getByRole('button', { name: 'match', exact: true }).click()
  await page.getByRole('menuitem', { name: 'All projects' }).click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
})

test('a different file needs a clear yes', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await page.reload()
  const renamed = join(folder, 'other.mkv')
  copyFileSync(recording, renamed)
  await page.getByTestId('file').setInputFiles(renamed)
  await expect(page.getByRole('heading', { name: 'Is this the same recording?' })).toBeVisible()
  await page.getByRole('button', { name: 'Use this one anyway' }).click()
  await expect(cuts(page)).toHaveCount(2)
  await expect(page.getByText('other.mkv, 1920×1080, 60 fps')).toBeVisible()
})

test('a full disk is said clearly, and the work stays and is saved later', async ({ page }) => {
  await openRecording(page, recording)
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The disk is full', 'QuotaExceededError')
    }
    Object.assign(window, { freeDisk: () => { IDBObjectStore.prototype.put = put } })
  })
  await press(page, ...TWO_CUTS)
  await expect(page.getByTestId('saved')).toHaveText('Not saved')
  await expect(page.getByRole('alert'))
    .toContainText("Your last changes aren't saved: this browser's storage is full.")
  await expect(cuts(page)).toHaveCount(2)
  await press(page, 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(3)
  // Leaving would lose work, so it is refused.
  await page.getByRole('button', { name: 'match', exact: true }).click()
  await page.getByRole('menuitem', { name: 'All projects' }).click()
  await expect(cuts(page)).toHaveCount(3)

  await page.evaluate(() => (window as unknown as { freeDisk(): void }).freeDisk())
  await expect(page.getByTestId('saved')).toHaveText('Saved in this browser', { timeout: 8000 })
  await page.reload()
  await expect(page.getByText('Your 3 cuts are safe.')).toBeVisible()
})

test('a second tab can look but not change, and takes over later', async ({ page, context }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  const second = await context.newPage()
  await second.goto(page.url())
  await second.getByTestId('file').setInputFiles(recording)
  await expect(second.getByText('This project is open in another tab.')).toBeVisible()
  await expect(cuts(second)).toHaveCount(2)
  await press(second, 'Delete', 'i', SECOND, 'o', 'Control+z')
  await expect(cuts(second)).toHaveCount(2)

  await press(page, 'Delete')
  await expectSaved(page)
  await page.close()
  await expect(second.getByText('You can edit here now.')).toBeVisible()
  await expect(cuts(second)).toHaveCount(1)
  await press(second, 'i', SECOND, 'o')
  await expect(cuts(second)).toHaveCount(2)
})

test('a damaged project is kept and can be saved as a file', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await store(page, { clips: 'gone' })
  await page.reload()
  await expect(page.getByRole('heading', { name: "This project can't be opened" })).toBeVisible()
  const saving = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save a copy' }).click()
  expect(readFileSync(await (await saving).path(), 'utf8')).toContain('"clips": "gone"')
  await page.getByRole('button', { name: 'All projects' }).click()
  await expect(page.getByRole('button', { name: /^match/ })).toBeVisible()
})

test('text that a trim leaves no room for is moved, and it says so', async ({ page }) => {
  await openRecording(page, recording)
  await expectSaved(page)
  const mediaId = await page.evaluate(() => new Promise<string>((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const get = opening.result.transaction('projects').objectStore('projects').getAll()
      get.addEventListener('success', () => {
        opening.result.close()
        resolve(get.result[0].media[0].id)
      })
    })
  }))
  const text = { id: 'words', type: 'text', words: 'Goal', range: { start: 3, end: 4 },
    position: 'bottom', animation: 'pop', size: 'default', color: '#ffffff' }
  await store(page, { clips: [{ id: 'clip', name: 'Goal', finish: [],
    parts: [{ id: 'cut', mediaId, start: 1, end: 4, effects: [text] }] }] })
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(1)
  await press(page, SECOND, ']')
  expect(await cutTimes(page)).toEqual(['00:01 – 00:02'])
  await expect(page.getByRole('status')).toContainText('Text was moved to stay inside the cut.')
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  expect(await cutTimes(page)).toEqual(['00:01 – 00:04'])
})
