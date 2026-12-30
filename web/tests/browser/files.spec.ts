import { appendFileSync, copyFileSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { cuts, cutTimes, expectSaved, openRecording, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
/** Too large for Chrome to read all of it at once. */
let big: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-files-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 6)
  big = join(folder, 'big.mkv')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi',
    '-i', 'color=gray:s=1280x720:r=30:d=40,noise=alls=60:allf=t',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '30M', '-g', '60', big])
})
test.afterAll(() => rmSync(folder, { recursive: true }))

const SECOND = 'Shift+ArrowRight'
const TWO_CUTS = [SECOND, 'i', SECOND, 'o', 'i', SECOND, 'o']
const same = (page: Page) => page.getByRole('heading', { name: 'Is this the same recording?' })

async function allProjects(page: Page) {
  await page.getByRole('banner').getByRole('button').first().click()
  await page.getByRole('menuitem', { name: 'All projects' }).click()
}

test('the same recording again says that its project goes on', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await openRecording(page, recording)
  await expect(page.getByRole('status')).toContainText('Continuing match, 2 cuts.')
})

test('another recording with the same name and size gets its own project, if told so', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  const first = page.url()
  // Same name and size, but shorter.
  const other = join(mkdtempSync(join(folder, 'other-')), 'match.mkv')
  makeRecording(other, 5)
  appendFileSync(other, Buffer.alloc(statSync(recording).size - statSync(other).size))
  await page.getByTestId('file').setInputFiles(other)
  await expect(same(page)).toBeVisible()
  await page.getByRole('button', { name: 'Start a new project' }).click()
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
  await expect(cuts(page)).toHaveCount(0)
  expect(page.url()).not.toBe(first)
  await expect(page.getByText('match.mkv, 1920×1080')).toBeVisible()
  await press(page, 'i', SECOND, 'o')
  await expectSaved(page)
  // From now on, each file finds its own project.
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
  await page.getByTestId('file').setInputFiles(other)
  await expect(cuts(page)).toHaveCount(1)
})

/** Files that people pick by mistake, and what is said about them. */
function mistakes(): [path: string, reason: string][] {
  const place = mkdtempSync(join(folder, 'mistakes-'))
  const [sound, picture, text] = ['song.mp4', 'badge.mkv', 'notes.mp4'].map((name) => join(place, name))
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'aac', sound!])
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1',
    '-f', 'image2', '-c:v', 'png', picture!])
  writeFileSync(text!, '')
  return [[sound!, "song.mp4 isn't a video."], [picture!, "badge.mkv isn't a video."],
    [text!, 'notes.mp4 is empty.']]
}

test('a file that is not a video leaves the open project alone', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  const address = page.url()
  for (const [path, reason] of mistakes()) {
    await page.getByTestId('file').setInputFiles(path)
    await expect(page.getByRole('status')).toContainText(reason)
    await expect(cuts(page)).toHaveCount(2)
    expect(page.url()).toBe(address)
  }
  // The project still works.
  await press(page, SECOND, 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(3)
})

test('a project that waits for its recording says that a file is not a video', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await page.reload()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  const more: [string, string][] = ['png', 'wav'].map((ending) => {
    const path = join(folder, `other.${ending}`)
    run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', ending === 'png' ? 'color=red:s=64x64'
      : 'sine=d=1', ...(ending === 'png' ? ['-frames:v', '1'] : []), path])
    return [path, `other.${ending} isn't a video.`]
  })
  for (const [path, reason] of [...mistakes(), ...more]) {
    await page.getByTestId('file').setInputFiles(path)
    await expect(page.getByRole('status')).toContainText(reason)
    await expect(same(page)).toHaveCount(0)
    await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  }
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
})

test('a copy with another time of last change goes on without a question', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  const copy = join(mkdtempSync(join(folder, 'copy-')), 'match.mkv')
  copyFileSync(recording, copy)
  utimesSync(copy, new Date(), new Date(statSync(recording).mtimeMs - 86_400_000))
  await openRecording(page, copy)
  await expect(page.getByRole('status')).toContainText('Continuing match, 2 cuts.')
  await expect(cuts(page)).toHaveCount(2)
  // The same when a reload asks for the file.
  await expectSaved(page)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
})

test('if the player gives up on a good file, a click opens it again', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await page.locator('video').dispatchEvent('error')
  await expect(page.getByRole('heading', { name: 'The browser stopped playing match.mkv' })).toBeVisible()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await press(page, 'i', 'o')
  await page.getByRole('button', { name: 'Open it again' }).click()
  await expect(cuts(page)).toHaveCount(2)
  await press(page, SECOND, 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(3)
})

test('a file whose length is different is asked about, too', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await page.evaluate(() => new Promise<void>((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const store = opening.result.transaction('projects', 'readwrite').objectStore('projects')
      const get = store.get(location.hash.slice(1))
      get.addEventListener('success', () => {
        get.result.media[0].duration = 5.5
        store.put(get.result).addEventListener('success', () => { opening.result.close(); resolve() })
      })
    })
  }))
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(same(page)).toBeVisible()
  await expect(page.getByText('00:05.5 long')).toBeVisible()
  await page.getByRole('button', { name: 'Use this one anyway' }).click()
  await expect(page.getByRole('status')).toContainText('Continuing match, 2 cuts.')
  expect(await cutTimes(page)).toHaveLength(2)
})

for (const [what, change] of [
  ['changes on disk', (path: string) => appendFileSync(path, 'more')],
  ['disappears', (path: string) => rmSync(path)],
] as const) {
  test(`a recording that ${what} stops the marking`, async ({ page, trouble }) => {
    const path = join(mkdtempSync(join(folder, 'gone-')), 'big.mkv')
    copyFileSync(big, path)
    await openRecording(page, path)
    await press(page, SECOND, 'i', SECOND, 'o')
    await expectSaved(page)
    change(path)
    await page.getByLabel('Recording time. Type to jump').fill('00:33')
    await press(page, 'Enter')
    await expect(page.getByRole('heading', { name: "big.mkv changed or can't be reached" }))
      .toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('Your 1 cut is safe.')).toBeVisible()
    // The last message was about the editor.
    await expect(page.getByText('Cut 1 added')).toHaveCount(0)
    await press(page, 'i', 'o')
    await expect(page.getByRole('button', { name: 'Choose it again' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export zip' }).last()).toBeVisible()
    // Chrome reports the failed reading itself. Anything else would still be trouble.
    trouble.errors = trouble.errors.filter((one) =>
      !/ERR_UPLOAD_FILE_CHANGED|ERR_FILE_NOT_FOUND/.test(one))
  })
}

test('with storage blocked, an exported project can be left', async ({ page }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('No', 'QuotaExceededError') }
    Object.assign(window, { showSaveFilePicker: undefined })
  })
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(page.getByTestId('saved')).toHaveText('Not saved')
  await allProjects(page)
  await expect(cuts(page)).toHaveCount(2)
  await press(page, 'Control+s')
  const saving = page.waitForEvent('download')
  await press(page, 'Enter')
  await saving
  // A later change is not in that zip.
  await press(page, 'Delete')
  await allProjects(page)
  await expect(cuts(page)).toHaveCount(1)
  await press(page, 'Control+z')
  await allProjects(page)
  await expect(page.getByRole('button', { name: 'Open a recording' })).toBeVisible()
})

test("a damaged project doesn't block its recording, and can be deleted", async ({ page }) => {
  await openRecording(page, recording)
  await expectSaved(page)
  await page.evaluate(() => new Promise<void>((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const store = opening.result.transaction('projects', 'readwrite').objectStore('projects')
      const get = store.get(location.hash.slice(1))
      get.addEventListener('success', () => {
        store.put({ ...get.result, name: 'broken', clips: 'gone' })
          .addEventListener('success', () => { opening.result.close(); resolve() })
      })
    })
  }))
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await allProjects(page)
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(2)

  await page.getByRole('button', { name: 'Delete broken' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText("This can't be undone.")
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(2)
  await page.getByRole('button', { name: 'Delete broken' }).click()
  await dialog.getByRole('button', { name: 'Delete project' }).click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: /^match/ }).click()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
})

test('a project that is open in another tab is not deleted', async ({ page, context }) => {
  await openRecording(page, recording)
  await expectSaved(page)
  const second = await context.newPage()
  await second.goto('./')
  await second.getByRole('button', { name: 'Delete match' }).click()
  await second.getByRole('dialog').getByRole('button', { name: 'Delete project' }).click()
  await expect(second.getByRole('dialog')).toContainText('open in another tab')
  await second.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(second.getByRole('main').getByRole('listitem')).toHaveCount(1)
})

test('going back opens a project once', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await allProjects(page)
  await expect(page.getByRole('button', { name: 'Open a recording' })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('Your 2 cuts are safe.')).toBeVisible()
  await page.waitForTimeout(300)
  await expect(page.getByText('The other tab was closed')).toHaveCount(0)
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(2)
})

test('going back while an edge is dragged leaves nothing half open', async ({ page }) => {
  await page.goto('./')
  await openRecording(page, recording)
  await press(page, 'i', 'l', 'o')
  await expectSaved(page)
  await page.getByRole('button', { name: 'Show less time' }).click()
  const edge = (await page.getByTestId('close-up').locator('.hd.b').boundingBox())!
  await page.mouse.move(edge.x + 4, edge.y + 5)
  await page.mouse.down()
  await page.mouse.move(edge.x - 80, edge.y + 5, { steps: 4 })
  await page.goBack()
  await expect(page.getByRole('button', { name: 'Open a recording' })).toBeVisible()
  await page.mouse.move(edge.x - 120, edge.y + 5, { steps: 4 })
  await page.mouse.up()
  await expect(page.getByRole('banner').getByRole('button').first()).toHaveText('Clipscript Studio')
  await page.getByRole('button', { name: /^match/ }).click()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(1)
  expect(await cutTimes(page)).toEqual(['00:00 – 00:05'])
  await press(page, SECOND, 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(2)
})

test('renaming to nothing says why it is refused', async ({ page }) => {
  await openRecording(page, recording)
  await page.getByRole('banner').getByRole('button').first().click()
  await page.getByRole('menuitem', { name: 'Rename project' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('  ')
  await press(page, 'Enter')
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(/name/i)
})

test("Ctrl+S never reaches Chrome's own dialog", async ({ page }) => {
  await openRecording(page, recording)
  await page.evaluate(() => addEventListener('keydown', (event) => setTimeout(() => {
    if (event.key === 's') document.body.dataset['stopped'] = String(event.defaultPrevented)
  }), { capture: true }))
  const stopped = async () => {
    await press(page, 'Control+s')
    await expect(page.locator('body')).toHaveAttribute('data-stopped', 'true')
    await page.evaluate(() => delete document.body.dataset['stopped'])
  }
  await press(page, '?')
  await stopped()
  await press(page, 'Escape')
  await page.getByRole('banner').getByRole('button').first().click()
  await stopped()
})

test('a very long file name stays inside the page', async ({ page }) => {
  const long = join(folder, `${'x'.repeat(180)}.mkv`)
  copyFileSync(recording, long)
  await openRecording(page, long)
  const fits = () => page.evaluate(() => {
    const dialog = document.querySelector('dialog')
    return document.documentElement.scrollWidth <= innerWidth
      && (!dialog || dialog.scrollWidth <= dialog.clientWidth)
      && document.querySelector('.stage, .card, dialog')!.getBoundingClientRect().right <= innerWidth
  })
  expect(await fits()).toBe(true)
  await press(page, 'Control+s')
  expect(await fits()).toBe(true)
  await press(page, 'Escape')
  await page.reload()
  await expect(page.getByRole('heading', { name: /^Choose x/ })).toBeVisible()
  expect(await fits()).toBe(true)
})

test('an import says why it has to wait for work that is not saved', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'Control+s')
  const saving = page.waitForEvent('download')
  await press(page, 'Enter')
  const zip = join(folder, 'match.zip')
  await (await saving).saveAs(zip)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('No', 'QuotaExceededError') }
  })
  await press(page, 'Delete')
  await expect(page.getByTestId('saved')).toHaveText('Not saved')
  await page.getByTestId('file').setInputFiles(zip)
  await page.getByRole('dialog').getByRole('button', { name: 'Import' }).click()
  await expect(page.getByRole('dialog')).toContainText('Your last changes are not saved.')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(cuts(page)).toHaveCount(1)
})

test('an export that needs a changed recording says so', async ({ page, trouble }) => {
  const path = join(mkdtempSync(join(folder, 'export-')), 'match.mkv')
  copyFileSync(recording, path)
  await page.addInitScript(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await openRecording(page, path)
  appendFileSync(path, 'more')
  await press(page, 'Control+s')
  await page.getByLabel(/^Include match.mkv/).check()
  await page.getByRole('dialog').getByRole('button', { name: 'Export zip' }).click()
  await expect(page.getByRole('dialog').getByRole('alert'))
    .toContainText('match.mkv was changed, moved or deleted after you opened it')
  trouble.errors = trouble.errors.filter((one) => !one.includes('ERR_UPLOAD_FILE_CHANGED'))
})

test('what slow motion needs to know about a recording is stored with it', async ({ page }) => {
  await openRecording(page, recording)
  await expectSaved(page)
  const stored = await page.evaluate(() => new Promise<unknown>((resolve) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('success', () => {
      const get = opening.result.transaction('projects').objectStore('projects').getAll()
      get.addEventListener('success', () => {
        opening.result.close()
        resolve(get.result[0].media[0])
      })
    })
  }))
  // MKV files count in milliseconds.
  expect(stored).toMatchObject({ timescale: 1000, fps: [60, 1], hasAudio: true })
})

test('nothing can be marked while the player hangs', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, SECOND, 'i', SECOND, 'o', SECOND, 'i', SECOND)
  // A player that never arrives, as with a disk that has gone to sleep.
  await page.locator('video').evaluate((video) =>
    Object.defineProperty(video, 'seeking', { value: true, configurable: true }))
  await page.waitForTimeout(1100)
  for (const key of ['o', 'i', ']']) {
    await press(page, key)
    await expect(page.getByRole('status')).toContainText('The picture is still loading.')
    await press(page, 'Escape')
    await expect(page.getByRole('status')).toContainText('Cut starts at 00:03.000')
  }
  expect(await cutTimes(page)).toEqual(['00:01 – 00:02'])
  await page.locator('video').evaluate((video) => Reflect.deleteProperty(video, 'seeking'))
  await press(page, 'o')
  expect(await cutTimes(page)).toEqual(['00:01 – 00:02', '00:03 – 00:04'])
})

/** A shorter recording with the same name and size. */
function shorter(): string {
  const path = join(mkdtempSync(join(folder, 'shorter-')), 'match.mkv')
  makeRecording(path, 5)
  appendFileSync(path, Buffer.alloc(statSync(recording).size - statSync(path).size))
  return path
}

test('a file finds the project it fits, not just the newest', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expectSaved(page)
  await page.getByTestId('file').setInputFiles(shorter())
  await page.getByRole('button', { name: 'Start a new project' }).click()
  await expect(cuts(page)).toHaveCount(0)
  await press(page, 'i', SECOND, 'o')
  await expectSaved(page)
  const copy = join(mkdtempSync(join(folder, 'copy-')), 'match.mkv')
  copyFileSync(recording, copy)
  utimesSync(copy, new Date(), new Date(statSync(recording).mtimeMs - 86_400_000))
  await openRecording(page, copy)
  await expect(page.getByRole('status')).toContainText('Continuing match, 2 cuts.')
})

test("a file that is too short for the cuts is not called unreachable", async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'l', 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(1)
  await expectSaved(page)
  await page.getByTestId('file').setInputFiles(shorter())
  await page.getByRole('button', { name: 'Use this one anyway' }).click()
  await expect(page.getByRole('heading', { name: "This file doesn't fit your cuts" })).toBeVisible()
  await expect(page.getByText('The recording is only 00:05 long.')).toBeVisible()
  await expect(page.getByText('Your 1 cut is safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(recording)
  await expect(cuts(page)).toHaveCount(1)
})
