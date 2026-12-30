/** Things going wrong around the work: damaged zips, files that change or go, and no storage. */
import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { cuts, cutTimes, expectSaved, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-trouble-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 6)
})
test.afterAll(() => rmSync(folder, { recursive: true, force: true }))

const SECOND = 'Shift+ArrowRight'
const TWO_CUTS = [SECOND, 'i', SECOND, 'o', 'i', SECOND, 'o']
const TIMES = ['00:01 – 00:02', '00:02 – 00:03']

/** Chrome's picker for saving can't be driven, so the zip is a download, as in other browsers. */
async function exportZip(page: Page, name: string, include = false): Promise<string> {
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await press(page, 'Control+s')
  if (include) await page.getByLabel(/^Include match.mkv/).check()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  const path = join(folder, name)
  await (await download).saveAs(path)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  return path
}

test('a zip damaged anywhere is refused or whole, and the open work stays', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  const good = readFileSync(await exportZip(page, 'good.zip'))
  const address = page.url()
  const damage: [name: string, bytes: Buffer][] = [
    ['empty', Buffer.alloc(0)],
    ['text', Buffer.from('this is not a zip')],
    ['cut short', good.subarray(0, good.length - 30)],
    ['first half', good.subarray(0, good.length >> 1)],
    ...[0.05, 0.2, 0.4, 0.6, 0.8, 0.95].map((share): [string, Buffer] => {
      const bytes = Buffer.from(good)
      bytes[Math.floor(good.length * share)]! ^= 0xff
      return [`byte changed at ${share}`, bytes]
    }),
  ]
  let refused = 0
  for (const [name, bytes] of damage) {
    await page.getByTestId('file').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: bytes })
    const bad = page.getByRole('heading', { name: "Can't import this zip" })
    const ready = page.getByRole('button', { name: 'Import', exact: true })
    await expect(bad.or(ready.and(page.locator(':enabled'))), name).toBeVisible()
    if (await bad.isVisible()) {
      refused++
      await expect(page.getByRole('dialog').getByRole('alert')).not.toBeEmpty()
      await expect(page.getByText('Nothing was changed.')).toBeVisible()
    }
    await press(page, 'Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Shortcuts still reach the work underneath.
    expect(page.url()).toBe(address)
    expect(await cutTimes(page)).toEqual(TIMES)
  }
  // Damage in a script or the note doesn't matter, because they are not read back.
  expect(refused).toBeGreaterThanOrEqual(5)
  await page.getByRole('banner').getByRole('button').first().click()
  await page.getByRole('menuitem', { name: 'All projects' }).click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
})

test('a zip whose recording was cut off still gives the cuts back', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  const work = mkdtempSync(join(folder, 'cut-off-'))
  run('unzip', ['-q', await exportZip(page, 'with.zip', true), '-d', work])
  const video = readFileSync(join(work, 'match.mkv'))
  writeFileSync(join(work, 'match.mkv'), video.subarray(0, 300))
  const zip = join(folder, 'cut-off.zip')
  run('zip', ['-q', '-j', '-0', zip, join(work, 'match.mkv'), join(work, 'project.json')])
  const before = page.url()
  await page.getByTestId('file').setInputFiles(zip)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page).not.toHaveURL(before)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  const anyway = page.getByRole('button', { name: 'Use this one anyway' })
  await expect(anyway.or(page.getByRole('button', { name: 'End cut' }))).toBeVisible()
  if (await anyway.isVisible()) await anyway.click()
  await expect(cuts(page)).toHaveCount(2)
  expect(await cutTimes(page)).toEqual(TIMES)
})

test('a recording that is deleted while open: the cuts can be exported and used again',
  async ({ page, trouble }) => {
    const path = join(mkdtempSync(join(folder, 'gone-')), 'match.mkv')
    copyFileSync(recording, path)
    await openRecording(page, path)
    await press(page, ...TWO_CUTS)
    await expectSaved(page)
    renameSync(path, `${path}.moved`)
    // The browser may have read a small file already, so the way on is a reload.
    const zip = await exportZip(page, 'gone.zip')
    expect(run('unzip', ['-p', zip, 'Clip-1.clj']).toString().match(/\(cut/g)).toHaveLength(2)
    await page.reload()
    await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
    await page.getByTestId('file').setInputFiles(recording)
    await expect(cuts(page)).toHaveCount(2)
    expect(await cutTimes(page)).toEqual(TIMES)
    trouble.errors = trouble.errors.filter((one) => !/ERR_(UPLOAD_FILE_CHANGED|FILE_NOT_FOUND)/.test(one))
  })

test('with no storage at all, the work can still be made, exported and imported again', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: {
      open() { throw new DOMException('Storage is not allowed here', 'SecurityError') } } })
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage is not allowed here', 'SecurityError') } })
  })
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(page.getByTestId('saved')).toHaveText('Not saved')
  await expect(page.getByRole('alert')).toContainText('Keep this tab open and export the zip.')
  expect(await cutTimes(page)).toEqual(TIMES)
  const zip = await exportZip(page, 'unsaved.zip')
  expect(run('unzip', ['-p', zip, 'Clip-1.clj']).toString().match(/\(cut/g)).toHaveLength(2)
})

test('files that are not videos leave the open work as it is', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  const address = page.url()
  const sound = join(folder, 'song.mp4')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=2', '-c:a', 'aac', sound])
  const picture = join(folder, 'picture.mkv')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1',
    '-f', 'image2', '-c:v', 'png', picture])
  const broken = join(folder, 'broken.mkv')
  writeFileSync(broken, readFileSync(recording).subarray(0, 200))
  const files: [path: string, reason: RegExp][] = [[sound, /song\.mp4 isn't a video\./],
    [picture, /picture\.mkv isn't a video\./], [broken, /broken\.mkv (isn't a video|is damaged or cut off)\./]]
  for (const [file, reason] of files) {
    await page.getByTestId('file').setInputFiles(file)
    await expect(page.getByRole('status')).toContainText(reason)
    expect(page.url()).toBe(address)
    expect(await cutTimes(page)).toEqual(TIMES)
    // The picture, the shortcuts and undo still work.
    await press(page, 'Home', 'l', 'j', 'i', SECOND, 'o')
    await expect(cuts(page)).toHaveCount(3)
    await press(page, 'Control+z')
    expect(await cutTimes(page)).toEqual(TIMES)
  }
  const zip = await exportZip(page, 'after.zip')
  expect(run('unzip', ['-p', zip, 'Clip-1.clj']).toString().match(/\(cut/g)).toHaveLength(2)
  await page.reload()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  expect(await cutTimes(page)).toEqual(TIMES)
})
