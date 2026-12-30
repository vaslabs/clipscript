/** The "Skill issue" clip, made as a person makes it, watched here, and compared with the real video. */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { clipClock, picture, switchTo } from './clip-view.ts'
import { clock, cuts, openRecording, press } from './editor.ts'
import {
  add, answerWith, chooseWhole, makePicture, makeTone, openRow, panel, plainInput, SECOND, type,
} from './effecting.ts'
import { expect, test } from './fixtures.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-clip-journey-'))
  recording = join(folder, 'match.mkv')
  // Moving, colored pictures, so that a wrong frame, crop or zoom is noticed.
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=60:d=16',
    '-f', 'lavfi', '-i', 'sine=440:d=16', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', recording])
})
test.afterAll(() => rmSync(folder, { recursive: true }))

async function goTo(page: Page, time: string) {
  await clock(page).fill(time)
  await press(page, 'Enter')
}

/** SSIM of a picture and a frame of a video, both as small as the picture. */
function likeness(video: string, frame: number, png: string): number {
  const seen = run('ffmpeg', ['-v', 'error', '-i', video, '-i', png, '-filter_complex',
    `[0:v]select=eq(n\\,${frame}),setpts=0[a];[1:v]setpts=0,format=yuv420p[b];`
    + '[a][b]scale2ref=flags=area[c][d];[c]format=yuv420p,setsar=1[e];[d]setsar=1[f];'
    + '[e][f]ssim=stats_file=-', '-frames:v', '1', '-f', 'null', '-']).toString()
  return Number(/All:([\d.]+)/.exec(seen)![1])
}

test('the "Skill issue" clip looks as in the video of make-video.sh', async ({ page }) => {
  test.setTimeout(240_000)
  await plainInput(page)
  await openRecording(page, recording)
  // The goal, and then the replay: slow, and closer.
  await goTo(page, '0004')
  await press(page, 'i', SECOND, SECOND, SECOND, SECOND, 'o')
  await goTo(page, '0006')
  await press(page, 'i', SECOND, SECOND, 'o')
  await add(page, 'Slow')
  await add(page, 'Zoom')
  await panel(page).getByRole('radio', { name: 'Right', exact: true }).click()
  await press(page, 't')
  await page.keyboard.type('Again.')
  await press(page, 'Enter', 'ArrowUp')
  await goTo(page, '0006')
  await press(page, 't')
  await page.keyboard.type('Skill issue')
  await press(page, 'Enter')
  await panel(page).getByRole('radio', { name: 'Big' }).click()
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await panel(page).getByLabel('Animation').selectOption('bounce')
  await add(page, 'Shake')
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await panel(page).getByRole('radio', { name: 'Whole picture' }).click()
  await answerWith(page, makeTone(folder, 'track.wav', 10), () => add(page, 'Music'))
  await answerWith(page, makePicture(folder, 'badge.png', 'red'), () => add(page, 'Logo'))
  await expect(panel(page).getByRole('listitem')).toHaveCount(2)
  await add(page, 'Fade out')
  await expect(page.getByTestId('length')).toHaveText('00:08')

  // Watched to its end once, with nothing to complain about.
  await goTo(page, '0004')
  await switchTo(page, 'Finished clip').click()
  await expect(clipClock(page)).toHaveValue('00:00.000')
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(clipClock(page)).toHaveValue('00:07.983')

  // A text that is open is shown at rest, so everything is closed for the pictures.
  await chooseWhole(page)
  await openRow(page, 'Music')
  const pictures: [number, string][] = []
  for (const time of ['0.5', '2.1', '3.25', '4.5', '5.3', '7.6']) {
    const frame = Math.round(Number(time) * 60)
    await clipClock(page).fill(time)
    await press(page, 'Enter')
    // The place is said at once, and the picture follows.
    await page.waitForTimeout(700)
    const png = await picture(page).evaluate((one) => (one as HTMLCanvasElement).toDataURL())
    const path = join(folder, `${frame}.png`)
    writeFileSync(path, Buffer.from(png.split(',')[1]!, 'base64'))
    pictures.push([frame, path])
  }

  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  const download = page.waitForEvent('download')
  await press(page, 'Control+s', 'Enter')
  const [zip, made] = [join(folder, 'clip.zip'), join(folder, 'clip')]
  await (await download).saveAs(zip)
  mkdirSync(made)
  run('unzip', ['-q', zip, '-d', made])
  run('cp', [recording, made])
  await promisify(execFile)(join(ROOT, 'make-video.sh'), ['Clip-1.clj', 'out.mp4'],
    { cwd: made, env: { ...process.env, CLIPSCRIPT_EXTENSIONS: join(folder, 'none') } })
  const alike = pictures.map(([frame, path]) => [frame, likeness(join(made, 'out.mp4'), frame, path)] as const)
  console.log('likeness to the video, by frame:', alike)
  for (const [frame, value] of alike) expect(value, `frame ${frame}`).toBeGreaterThan(0.95)
  // A neighbouring second is not that much alike, so this would notice a wrong one.
  expect(likeness(join(made, 'out.mp4'), 90, pictures[0]![1])).toBeLessThan(0.95)
})

/* oxlint-disable unicorn/consistent-function-scoping -- what runs in the page is written inside what is sent */
test('with 100 cuts and several effects each, keys and edits stay quick', async ({ page }) => {
  test.setTimeout(120_000)
  const long = join(folder, 'long.mkv')
  makeRecording(long, 30, '30', '640:360')
  await plainInput(page)
  await openRecording(page, long)
  await press(page, 'i', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'o')
  for (const name of ['Text', 'Slow', 'Zoom', 'Black and white', 'Volume']) await add(page, name)
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }))
  const download = page.waitForEvent('download')
  await press(page, 'Escape', 'Control+s', 'Enter')
  const zip = join(folder, 'one.zip')
  await (await download).saveAs(zip)
  const project = JSON.parse(run('unzip', ['-p', zip, 'project.json']).toString())
  const [part] = project.clips[0].parts
  project.clips[0].parts = Array.from({ length: 100 }, (_, i) => ({ ...part, id: `p${i}`,
    effects: part.effects.map((one: object, k: number) => ({ ...one, id: `p${i}e${k}`,
      ...('words' in one && { words: `Text ${i}`, range: undefined }) })) }))
  const many = join(folder, 'many')
  mkdirSync(many)
  writeFileSync(join(many, 'project.json'), JSON.stringify(project))
  execZip(many)
  await page.getByTestId('file').setInputFiles(join(many, 'many.zip'))
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText('Your 100 cuts are safe.')).toBeVisible()
  await page.getByTestId('file').setInputFiles(long)
  await expect(cuts(page)).toHaveCount(100)
  // The engine is loaded once before, as it is after the first use.
  await press(page, 'p')
  await page.waitForTimeout(1500)
  await expect(clipClock(page)).toHaveValue('00:00.000')
  await press(page, 'p')
  await page.waitForTimeout(500)
  const { slowest, tasks } = await page.evaluate(async () => {
    const tooLong: number[] = []
    const observer = new PerformanceObserver((list) => tooLong.push(...list.getEntries().map((one) => one.duration)))
    observer.observe({ type: 'longtask' })
    const times: Record<string, number> = {}
    const painted = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)) })
    for (let round = 0; round < 5; round++)
      for (const key of ['p', 'ArrowDown', 'ArrowRight', 'l', 'ArrowRight', 'j', 't', 'p']) {
        await painted()
        const start = performance.now()
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
        await painted()
        times[key] = Math.max(times[key] ?? 0, Math.round(performance.now() - start))
        if (key === 't') (document.activeElement as HTMLElement).blur()
      }
    await new Promise((done) => { setTimeout(done, 500) })
    return { slowest: times, tasks: tooLong }
  })
  console.log('finished clip, 100 cuts: slowest key press to painted, in ms:', slowest, 'long tasks:', tasks)
  expect(Math.max(...Object.values(slowest))).toBeLessThan(100)
  expect(tasks).toEqual([])
  // Every letter is an edit of a text that is on screen.
  await press(page, 'p', 't')
  const typing = await page.evaluate(() => {
    const field = document.activeElement as HTMLInputElement
    return Array.from('A few words', (_, i) => {
      const start = performance.now()
      field.value = 'A few words'.slice(0, i + 1)
      field.dispatchEvent(new InputEvent('input', { bubbles: true }))
      return Math.round(performance.now() - start)
    })
  })
  console.log('ms for each letter:', typing)
  expect(Math.max(...typing)).toBeLessThan(50)
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toHaveValue('A few words')
  await type(page, 'Words', 'Done')
})

function execZip(where: string): void {
  run('python3', ['-I', '-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1] + "/many.zip", "w"); '
    + 'z.write(sys.argv[1] + "/project.json", "project.json")', where])
}
