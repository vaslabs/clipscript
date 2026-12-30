/** Saving the finished clip as a video, from the dialog. */
import { mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { cuts, openRecording, press } from './editor.ts'
import { add, answerWith, chooseWhole, makeTone, message, panel, plainInput, row, TWO_CUTS } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-video-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(({ page }) => plainInput(page))

/** As in browsers without storage for files. */
const noStorage = (page: Page) =>
  page.addInitScript(() => { navigator.storage.getDirectory = () => Promise.reject(new DOMException('no', 'SecurityError')) })
/** What waits in the browser's own storage. */
const drafts = (page: Page) => page.evaluate(async () => {
  type Folder = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
  const names: string[] = []
  const place = await (await navigator.storage.getDirectory()).getDirectoryHandle('clipscript-finished', { create: true })
  for await (const name of (place as Folder).keys()) names.push(name)
  return names
})
const saveButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Save video' })
const dialog = (page: Page) => page.getByRole('dialog')
const go = (page: Page) => dialog(page).getByRole('button', { name: 'Save video' })

async function twoCuts(page: Page, path = recording) {
  await openRecording(page, path)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
}
/** Width, height and number of frames, and whether it has sound. */
function facts(path: string) {
  const seen = run('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_type,width,height,nb_read_frames', '-of', 'json', path]).toString()
  const { streams } = JSON.parse(seen) as { streams: Record<string, string | number>[] }
  const picture = streams.find((one) => one['codec_type'] === 'video')!
  return [picture['width'], picture['height'], Number(picture['nb_read_frames']),
    streams.some((one) => one['codec_type'] === 'audio')]
}

test('the clip is saved as a download', async ({ page }) => {
  await openRecording(page, recording)
  await expect(saveButton(page)).toBeDisabled()
  await press(page, ...TWO_CUTS)
  await saveButton(page).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Save video')
  await expect(dialog(page)).toContainText('00:05')
  await expect(dialog(page)).toContainText('1920×1080, 60 fps')
  await expect(dialog(page)).toContainText(/up to about \d+ MB/)
  const name = dialog(page).getByLabel('File name')
  await expect(name).toHaveValue('match-Clip-1')
  await name.fill('goal of the year.mp4')
  const download = page.waitForEvent('download')
  await go(page).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Saving goal-of-the-year.mp4')
  await expect(dialog(page).getByRole('progressbar')).toBeVisible()
  await expect(dialog(page)).toContainText('Keep this tab open. Closing it stops the save.')
  await expect(dialog(page)).toContainText(/\d+% *(About \d+ s left)?/)
  await expect(dialog(page)).not.toContainText('Frame')
  await expect(dialog(page).getByRole('heading')).toHaveText('The video is ready', { timeout: 40_000 })
  await expect(dialog(page)).toContainText('00:05 long')
  await expect(dialog(page)).toContainText("goal-of-the-year.mp4 is in your browser's downloads.")
  const path = join(folder, 'goal.mp4')
  await (await download).saveAs(path)
  expect(facts(path)).toEqual([1920, 1080, 300, true])
  await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(cuts(page)).toHaveCount(2)
})

test('a browser without storage for files keeps it in memory', async ({ page }) => {
  await noStorage(page)
  await twoCuts(page)
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await saveButton(page).click()
  await expect(dialog(page)).toContainText('1080×1920, vertical, 60 fps')
  const download = page.waitForEvent('download')
  // The button has the focus as soon as it can be used.
  await expect(go(page)).toBeFocused()
  await press(page, 'Enter')
  const path = join(folder, 'download.mp4')
  const made = await download
  expect(made.suggestedFilename()).toBe('match-Clip-1.mp4')
  await made.saveAs(path)
  expect(facts(path)).toEqual([1080, 1920, 300, true])
  await expect(dialog(page)).toContainText("match-Clip-1.mp4 is in your browser's downloads.")
})

test('Cancel leaves nothing behind, and nothing else ends it by accident', async ({ page }) => {
  await twoCuts(page)
  await saveButton(page).click()
  await go(page).click()
  await expect(dialog(page)).toContainText(/[1-9]\d*%/)
  await press(page, 'Escape', 'Escape')
  await page.evaluate(() => history.back())
  // Closing the page asks first.
  const asked = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const question = await asked
  expect(question.type()).toBe('beforeunload')
  await question.dismiss()
  await expect(dialog(page).getByRole('heading')).toHaveText('Saving match-Clip-1.mp4')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(message(page)).toContainText('Stopped. No video was saved.')
  expect(await drafts(page)).toEqual([])
  await expect(cuts(page)).toHaveCount(2)
})

test('what is missing is named, and leads to it', async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('Party 🎉')
  await press(page, 'Enter')
  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'song.wav', 1), () => add(page, 'Music'))
  await expect(row(page, 'Music')).toBeVisible()
  await expect(page.getByTestId('saved')).toHaveText('Saved in this browser')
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
  await saveButton(page).click()
  await expect(dialog(page)).toContainText('Missing here: song.wav.')
  await expect(dialog(page)).toContainText('“Party 🎉” in cut 2: the caption font has no character 🎉.')
  const box = dialog(page).getByRole('group', { name: 'Fix these first:' })
  await expect(box.getByRole('listitem')).toHaveCount(2)
  await expect(box.getByRole('listitem').getByRole('button')).toHaveText(['Show it', 'Show this text'])
  // The keyboard starts where the work is.
  await expect(box.getByRole('button', { name: 'Show it' })).toBeFocused()
  await expect(dialog(page).getByLabel('File name')).toHaveCount(0)
  await expect(dialog(page)).not.toContainText('Length')
  await expect(go(page)).toBeDisabled()
  await dialog(page).getByRole('button', { name: 'Show it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, 'Music').locator('.t')).toHaveAttribute('aria-expanded', 'true')
  await row(page, 'Music').getByRole('button', { name: 'Remove Music' }).click()
  await saveButton(page).click()
  await expect(dialog(page)).not.toContainText('Missing here')
  await dialog(page).getByRole('button', { name: 'Show this text' }).click()
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toHaveValue('Party 🎉')
  await panel(page).getByRole('textbox', { name: 'Words' }).fill('Party')
  await press(page, 'Enter')
  await saveButton(page).click()
  await expect(go(page)).toBeEnabled()
})

test('noise reduction is said to be missing before it starts, and the zip has it', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Reduce noise')
  await saveButton(page).click()
  await expect(dialog(page)).toContainText(
    "The saved video won't have Reduce noise. To get it, export the zip and run its script with make-video.sh.")
  await expect(go(page)).toBeEnabled()
  await expect(dialog(page)).not.toContainText('first:')
  await dialog(page).getByRole('button', { name: 'Export zip instead' }).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Export zip')
})

test('each dialog says which of the two someone wants', async ({ page }) => {
  await twoCuts(page)
  await saveButton(page).click()
  await expect(dialog(page)).toContainText('One MP4 to watch and share.')
  await expect(dialog(page)).not.toContainText('zip')
  await press(page, 'Escape')
  await expect(dialog(page)).toHaveCount(0)
  await press(page, 'Control+s')
  await expect(dialog(page)).toContainText('To watch or share the clip, save the video instead.')
  await dialog(page).getByRole('button', { name: 'save the video' }).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Save video')
})

test('a clip over 10 minutes is refused, with the zip instead', async ({ page }) => {
  const long = join(folder, 'long.mkv')
  makeRecording(long, 700, '5', '320:180')
  await openRecording(page, long)
  await press(page, 'i', 'l', 'o')
  await panel(page).getByLabel('End', { exact: true }).fill('11:00')
  await press(page, 'Enter')
  await saveButton(page).click()
  await expect(dialog(page)).toContainText(
    'This clip is 11:00 long. Videos saved here can be up to 10 minutes. Shorten it, or export the zip and run its script.')
  await expect(go(page)).toBeDisabled()
  await expect(dialog(page).getByRole('button', { name: 'Export zip instead' })).toBeVisible()
})

test('if it fails it says why, that the project is safe, and can be tried again', async ({ page }) => {
  await page.addInitScript(() => {
    const { prototype } = FileSystemFileHandle
    const real = prototype.createWritable
    prototype.createWritable = function (this: FileSystemFileHandle, ...all) {
      return (window as unknown as { works?: boolean }).works ? real.apply(this, all)
        : Promise.reject(new DOMException('full', 'QuotaExceededError'))
    }
  })
  await twoCuts(page)
  await saveButton(page).click()
  await go(page).click()
  await expect(dialog(page).getByRole('heading')).toHaveText("The video wasn't saved", { timeout: 40_000 })
  await expect(dialog(page)).toContainText('Your project is safe.')
  await expect(dialog(page).getByRole('button', { name: 'Export zip' })).toBeVisible()
  await page.evaluate(() => Object.assign(window, { works: true }))
  await dialog(page).getByRole('button', { name: 'Try again' }).click()
  await go(page).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('The video is ready', { timeout: 40_000 })
})

test('if the part that saves is not loaded, it can be tried again', async ({ page, trouble }) => {
  await twoCuts(page)
  await page.route('**/save-*.js', (route) => route.abort())
  await saveButton(page).click()
  await expect(dialog(page)).toContainText("The video can't be saved, because a part of the editor didn't load.")
  await page.unroute('**/save-*.js')
  await dialog(page).getByRole('button', { name: 'Try again' }).click()
  await expect(go(page)).toBeEnabled()
  trouble.errors.length = 0
})

test('if the recording goes away meanwhile, the dialog says so before anything else does', async ({ page, trouble }) => {
  const path = join(folder, 'noisy.mkv')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=60,noise=alls=60:allf=t',
    '-f', 'lavfi', '-i', 'sine=440:d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', path])
  await openRecording(page, path)
  await press(page, 'i', ...Array.from({ length: 11 }, () => 'l'), 'o')
  await saveButton(page).click()
  await go(page).click()
  await expect(dialog(page)).toContainText(/[1-9]\d*%/)
  renameSync(path, `${path}.gone`)
  await expect(dialog(page).getByRole('heading')).toHaveText("The video wasn't saved", { timeout: 40_000 })
  await expect(dialog(page)).toContainText('noisy.mkv was moved, changed or deleted. Choose it again.')
  expect(await drafts(page)).toEqual([])
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('heading', { name: "noisy.mkv changed or can't be reached" })).toBeVisible({ timeout: 20_000 })
  trouble.errors.length = 0
})

test("the tab's title says how far it is, and that it is done, until the person is back", async ({ page }) => {
  await page.addInitScript(() => {
    const titles: string[] = []
    Object.assign(window, { titles })
    addEventListener('DOMContentLoaded', () => new MutationObserver(() => titles.push(document.title))
      .observe(document.head, { childList: true, subtree: true, characterData: true }))
  })
  await twoCuts(page)
  const usual = await page.title()
  const away = (is: boolean) => page.evaluate((gone) => {
    document.hasFocus = () => !gone
    if (!gone) dispatchEvent(new Event('focus'))
  }, is)
  await saveButton(page).click()
  await go(page).click()
  await expect(page).toHaveTitle(/^\d+% – Saving$/)
  await away(true)
  await expect(page).toHaveTitle('Video is ready', { timeout: 40_000 })
  await away(false)
  await expect(page).toHaveTitle(usual)
  // Whoever is here sees it in the dialog.
  await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
  await page.evaluate(() => { (window as unknown as { titles: string[] }).titles.length = 0 })
  await saveButton(page).click()
  await go(page).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('The video is ready', { timeout: 40_000 })
  await expect(page).toHaveTitle(usual)
  expect(await page.evaluate(() => (window as unknown as { titles: string[] }).titles)).not.toContain('Video is ready')
  // Stopping it leaves the usual title.
  await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
  await saveButton(page).click()
  await go(page).click()
  await expect(page).toHaveTitle(/^\d+% – Saving$/)
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveTitle(usual)
})

test('a picture that this browser does not know: it says what helps, also for iPhones', async ({ page }) => {
  const path = join(folder, 'phone.mkv')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1', '-c:v', 'mpeg4', path])
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(path)
  await expect(page.getByRole('heading', { name: "This browser can't play this file" })).toBeVisible()
  const card = page.locator('.card')
  await expect(card).toContainText('convert it to H.264')
  await expect(card).toContainText('iPhones record HEVC')
  await expect(card).toContainText('Settings > Camera > Formats > Most Compatible')
})

test('an HDR recording says that colors look different in the finished clip', async ({ page }) => {
  const path = join(folder, 'hlg.webm')
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0xC03020:s=640x360:r=30:d=4', '-vf',
    'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv',
    '-c:v', 'libvpx-vp9', '-profile:v', '2', '-deadline', 'realtime', '-cpu-used', '8', path])
  const line = page.getByText("HDR: the finished clip's colors look stronger than here")
  await openRecording(page, path)
  await expect(line).toBeVisible()
  await openRecording(page, recording)
  await expect(line).toHaveCount(0)
})
