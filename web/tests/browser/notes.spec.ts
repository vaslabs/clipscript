/** Notes: a mode for saying in words what should happen in each cut, and copying a prompt. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { makeRecording } from '../media.ts'
import { cuts, expectSaved, openRecording, press } from './editor.ts'
import { add, message, panel, plainInput, SECOND, TWO_CUTS } from './effecting.ts'
import { expect, test } from './fixtures.ts'

let folder: string
let recording: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-notes-'))
  recording = join(folder, 'match.mkv')
  makeRecording(recording, 12)
})
test.afterAll(() => rmSync(folder, { recursive: true }))
test.beforeEach(({ page }) => plainInput(page))

const note = (page: Page) => page.getByRole('textbox', { name: 'What should happen in this cut?' })
const prompt = (page: Page) => page.getByRole('region', { name: 'Prompt' })
const mode = (page: Page, name: 'Edit' | 'Notes') =>
  page.getByRole('group', { name: 'What to work on' }).getByRole('button', { name })
const pickCut = (page: Page, index: number) => cuts(page).nth(index).locator('.pick').click()
const looks = (one: Locator) => one.evaluate((element) =>
  [getComputedStyle(element).color, getComputedStyle(element).fontFamily])

async function notedCuts(page: Page) {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await mode(page, 'Notes').click()
  await expect(note(page)).not.toBeFocused()
}

test('from cuts to a prompt', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openRecording(page, recording)
  await mode(page, 'Notes').click()
  await expect(panel(page)).toContainText('Mark a cut first.')
  await press(page, SECOND, 'i', SECOND, SECOND, 'o')
  await expect(note(page)).toBeFocused()
  await expect(cuts(page).getByRole('button', { name: /^Cut 1, / }))
    .toHaveAccessibleName('Cut 1, 00:01 to 00:03, plays for 2 s')
  await expect(panel(page)).toContainText('Esc when done')
  // Letters and Enter are words now, not shortcuts.
  await page.keyboard.type('zoom i o t')
  await press(page, 'Enter')
  await page.keyboard.type('second line')
  await expect(note(page)).toHaveValue('zoom i o t\nsecond line')
  // A textarea has its own color and font unless it is told otherwise.
  expect(await looks(note(page))).toEqual(await looks(page.locator('body')))
  await expect(cuts(page)).toHaveCount(1)
  await expect(cuts(page)).toContainText('zoom i o t')

  await press(page, 'Escape')
  await expect(note(page)).not.toBeFocused()
  await press(page, SECOND, 'i', SECOND, 'o')
  await expect(cuts(page)).toHaveCount(2)
  await expect(note(page)).toBeFocused()
  await expect(note(page)).toHaveValue('')
  await page.keyboard.type('slow motion')
  await expect(prompt(page)).toContainText('1. Scene of interest cut between [00:01 00:03]: zoom i o t\n   second line\n'
    + '2. Scene of interest cut between [00:04 00:05]: slow motion', { useInnerText: true })

  await panel(page).getByRole('button', { name: 'Copy' }).click()
  await expect(message(page)).toContainText('Prompt copied.')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await prompt(page).textContent())
})

test('each cut keeps its own note', async ({ page }) => {
  await notedCuts(page)
  await note(page).fill('second')
  await pickCut(page, 0)
  await expect(note(page)).toHaveValue('')
  await note(page).fill('first')
  await pickCut(page, 1)
  await expect(note(page)).toHaveValue('second')
  await pickCut(page, 0)
  await expect(note(page)).toHaveValue('first')

  await page.getByRole('button', { name: 'Move cut 1 later' }).click()
  await expect(prompt(page)).toContainText(/1\. .*second\s+2\. .*first/)

  await note(page).fill('other words')
  await press(page, 'Escape', 'Control+z')
  await expect(note(page)).toHaveValue('first')

  await expectSaved(page)
  await page.reload()
  await page.getByTestId('file').setInputFiles(recording)
  await mode(page, 'Notes').click()
  await expect(prompt(page)).toContainText(/1\. .*second\s+2\. .*first/)
})

test('both modes share the cuts', async ({ page }) => {
  await openRecording(page, recording)
  await press(page, ...TWO_CUTS)
  await add(page, 'Zoom')
  await mode(page, 'Notes').click()
  await expect(prompt(page)).toContainText('Already set, keep: (zoom 2')
  await expect(page.getByTestId('effect-bar')).toHaveCount(0)
  // T adds an effect, so it leads to where effects are.
  await press(page, 't')
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toBeFocused()
})

test('with the whole clip chosen there is a prompt but no note', async ({ page }) => {
  await notedCuts(page)
  await page.getByRole('button', { name: /^Whole clip, / }).click()
  await expect(panel(page)).toContainText('Choose a cut on the left to write its note.')
  await expect(note(page)).toHaveCount(0)
  await expect(prompt(page)).toContainText('2. Scene of interest')
})

test('in a second tab, notes can be read and the prompt copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await notedCuts(page)
  await note(page).fill('slow motion')
  await expectSaved(page)
  const second = await context.newPage()
  await plainInput(second)
  await second.goto(page.url())
  await second.getByTestId('file').setInputFiles(recording)
  await expect(second.getByText('This project is open in another tab.')).toBeVisible()
  await mode(second, 'Notes').click()
  await pickCut(second, 1)
  await expect(note(second)).toHaveValue('slow motion')
  await expect(note(second)).not.toBeEditable()
  await panel(second).getByRole('button', { name: 'Copy' }).click()
  await expect(message(second).filter({ hasText: 'Prompt copied.' })).toBeVisible()
})
