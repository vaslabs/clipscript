import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { cuts, cutTimes, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-zip-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 6)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const SECOND = 'Shift+ArrowRight'
const TIMES = ['00:01 – 00:02', '00:03 – 00:04']

async function cutTwice(page: Page) {
  await openRecording(page, recording)
  await press(page, SECOND, 'i', SECOND, 'o', SECOND, 'i', SECOND, 'o')
}

/** Without the picker for saving, as in other browsers, the zip is a download. */
async function exportZip(page: Page, name: string, include = false) {
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await press(page, 'Control+s')
  if (include) await page.getByLabel(/^Include match.mkv/).check()
  const download = page.waitForEvent('download')
  if (include) await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  else await press(page, 'Enter')
  const path = join(folder, name)
  const file = await download
  expect(file.suggestedFilename()).toBe('match.zip')
  await file.saveAs(path)
  await expect(page.getByRole('status')).toContainText('Exported match.zip.')
  return path
}

test('an exported zip opens as a new project with the same cuts', async ({ page }) => {
  await cutTwice(page)
  const zip = await exportZip(page, 'plain.zip')
  const names = run('unzip', ['-Z1', zip]).toString().trim().split('\n').toSorted()
  expect(names).toEqual(['Clip-1.clj', 'READ-ME.md', 'project.json'])
  expect(run('unzip', ['-p', zip, 'Clip-1.clj']).toString()).toContain('(cut [00:03 00:04])')

  const before = page.url()
  await page.getByTestId('file').setInputFiles(zip)
  await expect(page.getByText('Next, choose match.mkv on this computer.')).toBeVisible()
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  expect(await cutTimes(page)).toEqual(TIMES)
  expect(page.url()).not.toBe(before)
})

test('a zip with the recording opens without asking for anything', async ({ page }) => {
  await cutTwice(page)
  const zip = await exportZip(page, 'full.zip', true)
  const before = page.url()
  await page.getByTestId('file').setInputFiles(zip)
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page).not.toHaveURL(before)
  await expect(cuts(page)).toHaveCount(2)
  await page.reload()
  await expect(cuts(page)).toHaveCount(2)
})

test('in Chrome the zip is written straight to the chosen file', async ({ page }) => {
  await cutTwice(page)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle('chosen.zip', { create: true })
    Object.assign(window, { showSaveFilePicker: async () => handle })
  })
  await press(page, 'Control+s', 'Enter')
  await expect(page.getByRole('status')).toContainText('Exported chosen.zip.')
  const start = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle('chosen.zip')).getFile()
    return (await file.text()).slice(0, 2)
  })
  expect(start).toBe('PK')
})

test('a zip that is not a project is refused, and nothing changes', async ({ page }) => {
  const other = join(folder, 'photos.zip')
  writeFileSync(join(folder, 'photo.txt'), 'hello')
  run('zip', ['-q', '-j', other, join(folder, 'photo.txt')])
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(other)
  await expect(page.getByRole('heading', { name: "Can't import this zip" })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('project.json')
  await expect(page.getByText('Nothing was changed.')).toBeVisible()
})

test('an export can be stopped, and leaves nothing behind', async ({ page }) => {
  await cutTwice(page)
  await page.evaluate(() => {
    const state = { end: 'open' }
    // A disk so slow that there is time to stop.
    const createWritable = async () => new WritableStream({
      write: () => new Promise<void>((resolve) => { setTimeout(resolve, 300) }),
      close() { state.end = 'closed' }, abort() { state.end = 'aborted' },
    })
    Object.assign(window, { state,
      showSaveFilePicker: async () => ({ name: 'slow.zip', createWritable }) })
  })
  await press(page, 'Control+s')
  await page.getByLabel(/^Include match.mkv/).check()
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  await expect(page.getByRole('button', { name: 'Exporting…' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('status')).toContainText('Stopped. No zip was saved.')
  expect(await page.evaluate(() => (window as unknown as { state: { end: string } }).state.end))
    .toBe('aborted')
})

test('a damaged music file is named, and the rest still opens', async ({ page }) => {
  await cutTwice(page)
  const zip = await exportZip(page, 'music.zip')
  const work = mkdtempSync(join(folder, 'music-'))
  run('unzip', ['-q', zip, '-d', work])
  const path = join(work, 'project.json')
  const project = JSON.parse(readFileSync(path, 'utf8'))
  const sound = Buffer.from('0123456789'.repeat(100))
  project.media.push({ id: 'song', kind: 'music', name: 'track.wav', size: 1000, lastModified: 0 })
  project.clips[0].finish = [{ id: 'm', type: 'music', mediaId: 'song', volume: 0.5 }]
  writeFileSync(path, JSON.stringify(project))
  writeFileSync(join(work, 'track.wav'), sound)
  const bad = join(folder, 'bad.zip')
  run('zip', ['-q', '-0', '-j', bad, path, join(work, 'track.wav')])
  // One changed byte, so that its checksum is wrong.
  const bytes = readFileSync(bad)
  bytes[bytes.indexOf(sound) + 500] = 0
  writeFileSync(bad, bytes)

  await page.getByTestId('file').setInputFiles(bad)
  await expect(page.getByRole('dialog').getByText(/^track\.wav: .*damaged/)).toBeVisible()
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
})

test('Enter while a zip is still being read does not cancel the import', async ({ page }) => {
  await cutTwice(page)
  const zip = await exportZip(page, 'enter.zip')
  const before = page.url()
  // A fresh page has to load the part that reads zips, and here that takes a while.
  const reading = new AbortController()
  const waiting = once(reading.signal, 'abort')
  await page.route('**/zip-*.js', async (route) => { await waiting; await route.continue() })
  await page.reload()
  await page.getByTestId('file').setInputFiles(zip)
  await expect(page.getByRole('heading', { name: 'Import a project' })).toBeFocused()
  await press(page, 'Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  reading.abort()
  await expect(page.getByRole('button', { name: 'Import' })).toBeFocused()
  await press(page, 'Enter')
  await expect(page).not.toHaveURL(before)
})
