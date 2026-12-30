/** The finished clip on screen: the switch, its clock, and what a person can do there. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { clipClock, clipNumber, colored, inRecording, onPicture, picture, switchTo, YELLOW } from './clip-view.ts'
import { clock, cuts, cutTimes, expectSaved, openRecording, press } from './editor.ts'
import {
  add, answerWith, chooseWhole, makePicture, makeTone, message, openRow, panel, plainInput, row, SECOND,
  TWO_CUTS, type,
} from './effecting.ts'
import { expect, numberIn, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-clip-view-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(({ page }) => plainInput(page))

/** Cuts 1–3 and 5–8, with the first chosen and the playhead at its start. */
async function twoCuts(page: Page) {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await expect(cuts(page)).toHaveCount(2)
  await press(page, 'ArrowUp')
}

test('P shows the finished clip at the same moment, and back', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (request) => asked.push(request.url()))
  await twoCuts(page)
  await press(page, SECOND)
  await expect(switchTo(page, 'Recording')).toHaveAttribute('aria-pressed', 'true')
  // The engine and the caption font are only loaded when they are needed.
  expect(asked.filter((url) => /Montserrat|engine/.test(url))).toEqual([])

  await press(page, 'p')
  await expect(switchTo(page, 'Finished clip')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('video')).toBeHidden()
  await expect.poll(() => clipNumber(page)).toBe(120)
  await expect(clipClock(page)).toHaveValue('00:01.000')
  await expect(inRecording(page)).toHaveText('00:02.000')
  expect(asked.filter((url) => /Montserrat/.test(url))).toHaveLength(1)

  // The same keys, on the clock of the clip. Its second cut starts at 2 s.
  await press(page, 'ArrowRight')
  await expect.poll(() => clipNumber(page)).toBe(121)
  await press(page, 'ArrowLeft', SECOND)
  await expect.poll(() => clipNumber(page)).toBe(300)
  await expect(clipClock(page)).toHaveValue('00:02.000')
  await expect(inRecording(page)).toHaveText('00:05.000')
  await press(page, 'l')
  await expect.poll(() => clipNumber(page)).toBe(479)
  await press(page, 'j')
  await expect.poll(() => clipNumber(page)).toBe(60)
  await clipClock(page).fill('3')
  await press(page, 'Enter')
  await expect.poll(() => clipNumber(page)).toBe(360)
  await clipClock(page).fill('9')
  await press(page, 'Enter')
  await expect(message(page)).toContainText('The clip is 00:05 long.')
  await expect.poll(() => clipNumber(page)).toBe(479)
  await press(page, 'ArrowLeft', 'ArrowLeft')

  await switchTo(page, 'Recording').click()
  await expect(picture(page)).toBeHidden()
  await expect(clock(page)).toHaveValue('00:07.950')
  await expect.poll(() => numberIn(page, 'video')).toBe(477)
})

test('someone who only looks comes back to where they were', async ({ page }) => {
  await twoCuts(page)
  await clock(page).fill('10')
  await press(page, 'Enter', 'p')
  // That moment is in no cut, so the chosen cut is shown.
  await expect.poll(() => clipNumber(page)).toBe(60)
  await press(page, 'p')
  await expect(clock(page)).toHaveValue('00:10.000')
})

test('marking stays with the recording', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, 'p')
  await expect(message(page)).toContainText('Mark a cut first. The finished clip is your cuts, joined.')
  await expect(switchTo(page, 'Recording')).toHaveAttribute('aria-pressed', 'true')
  await press(page, ...TWO_CUTS)
  await press(page, 'p')
  await expect(page.getByRole('button', { name: /Start cut|End cut/ })).toHaveCount(0)
  const before = await cutTimes(page)
  for (const key of ['i', 'o']) {
    await press(page, 'Escape', key)
    await expect(message(page)).toContainText('Switch to the recording to mark cuts.')
  }
  expect(await cutTimes(page)).toEqual(before)
  await message(page).getByRole('button', { name: 'Recording' }).click()
  await expect(switchTo(page, 'Recording')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Start cut' })).toBeVisible()
  // Without its last cut there is no clip to show.
  await press(page, 'p', 'ArrowUp', 'ArrowUp', 'Delete', 'Delete')
  await expect(cuts(page)).toHaveCount(0)
  await expect(switchTo(page, 'Recording')).toHaveAttribute('aria-pressed', 'true')
})

test('it plays with its sound as the clock, to the end, and again', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'p', ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect.poll(async () => Number((await clipClock(page).inputValue()).slice(3))).toBeGreaterThan(0.5)
  await press(page, 'k')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  // The clock is drawn with the next picture of the screen.
  await page.waitForTimeout(100)
  const at = await clipClock(page).inputValue()
  await page.waitForTimeout(200)
  expect(await clipClock(page).inputValue()).toBe(at)
  // A click on the picture plays, as in the recording.
  await clipClock(page).fill('4.5')
  await press(page, 'Enter')
  await picture(page).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(clipClock(page)).toHaveValue('00:04.983')
  await press(page, ' ')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  // Switching goes on playing there, and only there.
  await press(page, 'p')
  await expect.poll(() => page.locator('video').evaluate((one) => (one as HTMLVideoElement).paused)).toBe(false)
  await press(page, 'p')
  await expect.poll(() => page.locator('video').evaluate((one) => (one as HTMLVideoElement).paused)).toBe(true)
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('an effect is one click away from being seen, and changes show at once', async ({ page }) => {
  await twoCuts(page)
  await expect(panel(page)).not.toContainText('not yet in the player')
  await press(page, 't')
  await page.keyboard.type('GOAL')
  await press(page, 'Enter')
  await expect(message(page)).toContainText('Text added.')
  await message(page).getByRole('button', { name: 'See it in the finished clip' }).click()
  await expect(switchTo(page, 'Finished clip')).toHaveAttribute('aria-pressed', 'true')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  // At its first moment it has only begun to appear, but it is shown at rest.
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  const low = await colored(page, YELLOW)
  expect(low.y).toBeGreaterThan(0.6)
  await panel(page).getByRole('radio', { name: 'Top left' }).click()
  await expect.poll(async () => (await colored(page, YELLOW)).y).toBeLessThan(0.4)

  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: 'Vertical' }).click()
  await expect.poll(async () => { const { width, height } = await colored(page, YELLOW); return height / width })
    .toBeCloseTo(16 / 9, 1)
  await press(page, 'Control+z')
  await expect.poll(async () => { const { width, height } = await colored(page, YELLOW); return height / width })
    .toBeCloseTo(9 / 16, 1)
  // There is nothing to offer when it is on screen already.
  await add(page, 'Fade out')
  await expect(message(page)).toContainText('Fade out added.')
  await expect(message(page).getByRole('button', { name: /See it/ })).toHaveCount(0)
})

test('choosing an effect goes to where it can be seen', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'ArrowDown', SECOND, SECOND, 't')
  await page.keyboard.type('LATE')
  await press(page, 'Enter')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await openRow(page, 'Text')
  await press(page, 'ArrowUp', 'p')
  await expect.poll(() => clipNumber(page)).toBe(60)
  await press(page, 'ArrowDown')
  await expect.poll(() => clipNumber(page)).toBe(300)
  // It was still open. Closing and opening it is choosing it again.
  await row(page, 'Text').locator('.t').click()
  await row(page, 'Text').locator('.t').click()
  await expect(inRecording(page)).toHaveText('00:07.000')
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  // New times take the picture along.
  await type(page, 'Starts', '00:05.5')
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  // The fade is at the end, and its last frame is black.
  await chooseWhole(page)
  await add(page, 'Fade out')
  const seconds = async () => Number((await clipClock(page).inputValue()).slice(3))
  await expect.poll(seconds).toBeGreaterThan(4.3)
  expect(await seconds()).toBeLessThan(4.9)
})

test('T adds text at this moment of the finished clip', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'p')
  await expect.poll(() => clipNumber(page)).toBe(60)
  await clipClock(page).fill('3')
  await press(page, 'Enter', 't')
  await page.keyboard.type('HERE')
  await press(page, 'Enter')
  // 3 s is 1 s into the second cut, whichever was chosen.
  await expect(panel(page).getByRole('heading')).toContainText('Cut 2')
  await expect(panel(page).getByLabel('Starts')).toHaveValue('00:06')
  await chooseWhole(page)
  await clipClock(page).fill('1.5')
  await press(page, 'Enter', 't')
  await expect(panel(page).getByLabel('Starts')).toHaveValue('00:01.5')
  await expect(panel(page).getByLabel('Ends')).toHaveValue('00:03.5')
})

test('text is dragged to one of nine places', async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('GOAL')
  await press(page, 'Enter', 'p')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  const text = await colored(page, YELLOW)
  const box = (await picture(page).boundingBox())!
  // The canvas is as large as the room for it, and the picture is in the middle of that.
  const scale = Math.min(box.width / text.width, box.height / text.height)
  const [width, height] = [text.width * scale, text.height * scale]
  const at = (x: number, y: number) =>
    [box.x + (box.width - width) / 2 + x * width, box.y + (box.height - height) / 2 + y * height] as const
  const targets = page.getByTestId('targets')
  await expect(targets).toHaveCount(0)
  await page.mouse.move(...at(text.x, text.y))
  await page.mouse.down()
  await page.mouse.move(...at(0.5, 0.5), { steps: 4 })
  await expect(targets.locator('i')).toHaveCount(9)
  await page.mouse.move(...at(0.85, 0.12), { steps: 4 })
  await expect(targets.locator('.on')).toHaveCount(1)
  await page.mouse.up()
  await expect(targets).toHaveCount(0)
  await expect(panel(page).getByRole('radio', { name: 'Top right' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await colored(page, YELLOW)).x).toBeGreaterThan(0.6)
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await press(page, 'Control+z')
  await expect(panel(page).getByRole('radio', { name: 'Bottom', exact: true })).toHaveAttribute('aria-checked', 'true')

  // A click on a text that isn't open opens it, and Escape gives up a drag.
  await chooseWhole(page)
  await page.mouse.click(...at(text.x, text.y))
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toHaveValue('GOAL')
  await page.mouse.move(...at(text.x, text.y))
  await page.mouse.down()
  await page.mouse.move(...at(0.1, 0.1), { steps: 4 })
  await press(page, 'Escape')
  await expect(targets).toHaveCount(0)
  await page.mouse.up()
  await expect(panel(page).getByRole('radio', { name: 'Bottom', exact: true })).toHaveAttribute('aria-checked', 'true')
})

test('says in plain words what is not there', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Reduce noise')
  await press(page, 'p', 'Escape')
  await expect(message(page)).toContainText("Reduce noise isn't heard here. It works when you run the script from the zip.")
  await press(page, 't')
  await page.keyboard.type('Party 🎉')
  await press(page, 'Enter', 'Escape')
  await expect(message(page)).toContainText('“Party 🎉” in cut 1: the caption font has no character 🎉.')
  // Everything else is still shown.
  await expect.poll(() => clipNumber(page)).toBe(60)
  await press(page, 'Control+z')

  await chooseWhole(page)
  await answerWith(page, makeTone(folder, 'song.wav', 1), () => add(page, 'Music'))
  await answerWith(page, makePicture(folder, 'badge.png', 'red'), () => add(page, 'Logo'))
  await expect(row(page, 'Logo')).toBeVisible()
  await expect.poll(async () => (await colored(page, [255, 0, 0])).count).toBeGreaterThan(500)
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
  await expect(cuts(page)).toHaveCount(2)
  await expect(switchTo(page, 'Recording')).toHaveAttribute('aria-pressed', 'true')
  await press(page, 'p')
  await expect.poll(() => clipNumber(page)).not.toBeNull()
  await expect(message(page)).toContainText("Missing here: badge.png, song.wav.")
  await message(page).getByRole('button', { name: 'Show the first' }).click()
  await expect(row(page, 'Logo').locator('.t')).toHaveAttribute('aria-expanded', 'true')
  await answerWith(page, join(folder, 'badge.png'), () =>
    row(page, 'Logo').getByRole('button', { name: /^Choose .* again$/ }).click())
  await expect.poll(async () => (await colored(page, [255, 0, 0])).count).toBeGreaterThan(500)
})

test('its timeline is the finished clip: seek, choose a cut, and keys', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'p')
  await expect.poll(() => clipNumber(page)).toBe(60)
  const lane = page.getByTestId('clip-cuts')
  await expect(lane.getByRole('button')).toHaveCount(2)
  const box = (await lane.boundingBox())!
  const head = page.getByRole('slider', { name: 'Finished clip' })
  await expect(head).toHaveAttribute('aria-valuemax', '5')
  // 80% of 5 s is 4 s, which is 7 s in the recording.
  const ruler = (await head.boundingBox())!
  await page.mouse.click(ruler.x + ruler.width * 0.8, ruler.y + 5)
  await expect(inRecording(page)).toHaveText(/^00:0(6\.9|7\.0)/)
  // A click on another cut chooses it, and goes to that moment.
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2)
  await expect(panel(page).getByRole('heading')).toContainText('Cut 2')
  await expect(clipClock(page)).toHaveValue(/^00:0(2\.9|3\.0)/)
  // The chosen cut lets the pointer through.
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2)
  await expect(inRecording(page)).toHaveText(/^00:0(6\.9|7\.0)/)
  await head.focus()
  await press(page, 'End')
  await expect(clipClock(page)).toHaveValue('00:04.983')
  await press(page, 'Home')
  await expect(clipClock(page)).toHaveValue('00:00.000')
})

test('after looking at the finished clip, Delete removes no cut until one is chosen', async ({ page }) => {
  await twoCuts(page)
  const nothing = async () => {
    await press(page, 'Delete')
    await expect(message(page)).toContainText('Nothing was removed.')
    await expect(cuts(page)).toHaveCount(2)
  }
  await press(page, 'p')
  await nothing()
  await expect.poll(() => clipNumber(page)).toBe(60)
  const lane = page.getByTestId('clip-cuts')
  const choose = () => lane.getByRole('button', { name: 'Cut 2' }).click()
  await choose()
  const ruler = (await page.getByRole('slider', { name: 'Finished clip' }).boundingBox())!
  await page.mouse.click(ruler.x + 40, ruler.y + 5)
  await nothing()
  await press(page, 'ArrowUp')
  await clipClock(page).fill('1')
  await press(page, 'Enter')
  await nothing()
  await switchTo(page, 'Recording').click()
  await nothing()
  await press(page, 'p')
  await choose()
  await press(page, 'Delete')
  await expect(cuts(page)).toHaveCount(1)
  await expect.poll(() => clipNumber(page)).not.toBeNull()
})

for (const width of [1100, 1280]) test(`switching moves nothing, and all of it fits, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 720 })
  await twoCuts(page)
  const places = () => Promise.all([page.locator('.pic:visible'), page.locator('.clocks'),
    page.locator('.marks button').last(), page.getByRole('region', { name: 'Timeline' }),
    page.getByRole('button', { name: 'Play', exact: true })].map((one) => one.boundingBox()))
  const tooWide = () => page.locator('.bar').evaluate((bar) => bar.scrollWidth - bar.clientWidth)
  const before = await places()
  expect(await tooWide()).toBe(0)
  await press(page, 'p')
  await expect(picture(page)).toBeVisible()
  const after = await places()
  // The button has its key again where there is room, so it may be wider.
  if (width === 1100) for (const all of [before, after]) all.splice(2, 1)
  expect(after).toEqual(before)
  expect(await tooWide()).toBe(0)
  // There is room for it here.
  await expect(page.locator('.marks kbd')).toBeVisible()
  await expect(page.locator('.shead')).not.toContainText('Your cuts')
})

test('for people who want less motion, a paused text is always at rest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('GOAL')
  await press(page, 'Enter')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  // Closed, so it isn't the chosen one.
  await row(page, 'Text').locator('.t').click()
  await press(page, 'p')
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
})

test('while the clip is still loading, it says so, and what is pressed then counts', async ({ page }) => {
  await page.route('**/Montserrat*', async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, 1500) })
    await route.continue()
  })
  await twoCuts(page)
  await press(page, 'p')
  await expect(message(page)).toContainText('Getting the finished clip ready…')
  await press(page, SECOND, SECOND, SECOND, 't')
  await expect(panel(page).getByRole('heading')).toContainText('Cut 2')
  await expect(panel(page).getByLabel('Starts')).toHaveValue('00:06')
  await expect(message(page)).not.toContainText('Getting')
  await expect(clipClock(page)).toHaveValue('00:03.000')
})

test('a cut chosen while the clip is still loading is what it shows', async ({ page }) => {
  await page.route('**/Montserrat*', async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, 700) })
    await route.continue()
  })
  await twoCuts(page)
  await press(page, 'p', SECOND, 'ArrowDown')
  await expect.poll(() => clipNumber(page)).toBe(300)
})

test('a warning goes with the next thing that works', async ({ page }) => {
  await twoCuts(page)
  await add(page, 'Reduce noise')
  await press(page, 'p')
  const warn = async () => {
    await press(page, 'i')
    await expect(message(page)).toContainText('Switch to the recording to mark cuts.')
  }
  const isGone = () => expect(message(page)).toContainText("Reduce noise isn't heard here.")
  for (const key of [' ', 'k', 'ArrowRight', 'l', SECOND, 'j']) {
    await warn()
    await press(page, key)
    await isGone()
  }
  await warn()
  await clipClock(page).fill('1')
  await press(page, 'Enter')
  await isGone()
  await warn()
  const ruler = (await page.getByRole('slider', { name: 'Finished clip' }).boundingBox())!
  await page.mouse.click(ruler.x + 40, ruler.y + 5)
  await isGone()
  // Also in the recording.
  await press(page, 'p', 'Escape')
  await press(page, 'o')
  await expect(message(page)).toContainText('Press I where the cut starts')
  await press(page, 'ArrowRight')
  await expect(message(page)).not.toContainText('Press I where')
})

test('an edit keeps the cut and its moment, not the time in the clip', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'p')
  const isAt = async (recorded: string, joined: string, number: number) => {
    await expect(inRecording(page)).toHaveText(recorded)
    await expect(clipClock(page)).toHaveValue(joined)
    await expect.poll(() => clipNumber(page)).toBe(number)
  }
  const go = async (to: string) => {
    await clipClock(page).fill(to)
    await press(page, 'Enter')
  }
  await go('3')
  await isAt('00:06.000', '00:03.000', 360)
  // Cut 1 is still the chosen one.
  await type(page, 'End', '00:02')
  await isAt('00:06.000', '00:02.000', 360)
  await press(page, 'Control+z')
  await isAt('00:06.000', '00:03.000', 360)
  await press(page, 'Control+Shift+z')
  await isAt('00:06.000', '00:02.000', 360)
  await press(page, 'Alt+ArrowDown')
  await isAt('00:06.000', '00:01.000', 360)
  await press(page, 'Control+z', 'Control+z')
  await isAt('00:06.000', '00:03.000', 360)
  // A moment that is gone: the nearest in that cut.
  await press(page, 'ArrowDown')
  await go('3')
  await type(page, 'Start', '00:07')
  await isAt('00:07.000', '00:02.000', 420)
  // Slow motion starts at this moment, so the moment stays. For all of the cut, it comes later.
  await go('2.5')
  await isAt('00:07.500', '00:02.500', 450)
  await add(page, 'Slow')
  await isAt('00:07.500', '00:02.500', 450)
  await row(page, 'Slow').getByRole('button', { name: 'Whole cut' }).click()
  await isAt('00:07.500', '00:03.000', 450)
  // A cut that is gone: what took its place.
  await press(page, 'ArrowUp', SECOND)
  await isAt('00:02.000', '00:01.000', 120)
  await press(page, 'Delete')
  await isAt('00:07.000', '00:00.000', 420)
})

test('while it plays, an edit to another cut goes on from the same moment', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'p')
  await type(page, 'End', '00:02')
  await clipClock(page).fill('1.2')
  await press(page, 'Enter', ' ')
  const now = async () => Number((await inRecording(page).textContent())!.slice(3))
  await expect.poll(now).toBeGreaterThan(5.5)
  const before = await now()
  const began = Date.now()
  await press(page, 'Control+z')
  await expect(page.locator('.clipc', { hasText: '00:05' }).first()).toBeVisible()
  await page.waitForTimeout(300)
  const passed = await now() - before
  expect(passed).toBeGreaterThan(0)
  expect(passed).toBeLessThan((Date.now() - began) / 1000 + 0.15)
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('Delete after a click on a text removes the text, and a double click edits it', async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('GOAL')
  await press(page, 'Enter', 'p')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  // Past its entrance, because only the chosen text is shown at rest.
  await clipClock(page).fill('0.5')
  await press(page, 'Enter')
  await chooseWhole(page)
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(500)
  const { point } = await onPicture(page)
  const { x, y } = await colored(page, YELLOW)
  await page.mouse.dblclick(...point(x, y))
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toBeFocused()
  await page.keyboard.type('WIN')
  await press(page, 'Enter')
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toHaveValue('WIN')
  await chooseWhole(page)
  await page.mouse.click(...point(x, y))
  await expect(row(page, 'Text').locator('.t')).toBeFocused()
  await press(page, 'Delete')
  await expect(message(page)).toContainText('Text removed.')
  await expect(row(page, 'Text')).toHaveCount(0)
  await expect(cuts(page)).toHaveCount(2)
})

test('[ and ] change the chosen cut in the finished clip too', async ({ page }) => {
  await twoCuts(page)
  await press(page, 'p', SECOND, ']')
  await expect.poll(() => cutTimes(page)).toEqual(['00:01 – 00:02', '00:05 – 00:08'])
  await press(page, 'Control+z')
  await clipClock(page).fill('0.5')
  await press(page, 'Enter', '[')
  await expect.poll(() => cutTimes(page)).toEqual(['00:01.5 – 00:03', '00:05 – 00:08'])
  await expect(inRecording(page)).toHaveText('00:01.500')
  // Elsewhere, it says where to go.
  await clipClock(page).fill('2.5')
  await press(page, 'Enter')
  for (const key of ['[', ']']) {
    await press(page, 'Escape', key)
    await expect(message(page)).toContainText('Go to a moment in cut 1 first.')
  }
  await panel(page).getByRole('button', { name: /^Use now/ }).first().click()
  await expect(message(page)).toContainText('Go to a moment in cut 1 first.')
  expect(await cutTimes(page)).toEqual(['00:01.5 – 00:03', '00:05 – 00:08'])
})

test('right after O, P opens at the start of that cut', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS, 'p')
  await expect(clipClock(page)).toHaveValue('00:02.000')
  await expect.poll(() => clipNumber(page)).toBe(300)
  await press(page, 'p')
  await expect(clock(page)).toHaveValue('00:08.000')
})

for (const shape of ['Original', 'Vertical']) test(`a drag shows where the text will land: ${shape}`, async ({ page }) => {
  await twoCuts(page)
  await press(page, 't')
  await page.keyboard.type('GOAL')
  await press(page, 'Enter', 'p')
  await panel(page).getByRole('radio', { name: 'Yellow' }).click()
  await clipClock(page).fill('0.5')
  await press(page, 'Enter')
  await chooseWhole(page)
  await panel(page).getByRole('radio', { name: shape }).click()
  await expect.poll(async () => (await colored(page, YELLOW)).count).toBeGreaterThan(100)
  const { point, share } = await onPicture(page)
  const from = await colored(page, YELLOW)
  await page.mouse.move(...point(from.x, from.y))
  await page.mouse.down()
  await page.mouse.move(...point(0.9, 0.05), { steps: 4 })
  const outline = (await page.getByTestId('targets').locator('b').boundingBox())!
  await page.mouse.up()
  await expect.poll(async () => (await colored(page, YELLOW)).y).toBeLessThan(0.4)
  const to = await colored(page, YELLOW)
  const middle = share(outline.x + outline.width / 2, outline.y + outline.height / 2)
  expect(Math.abs(middle.x - to.x)).toBeLessThan(0.03)
  expect(Math.abs(middle.y - to.y)).toBeLessThan(0.03)
})
