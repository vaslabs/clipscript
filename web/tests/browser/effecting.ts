/** Helpers for tests of the effects panel. */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { run } from '../media.ts'
import { press } from './editor.ts'
import { expect } from './fixtures.ts'

export const SECOND = 'Shift+ArrowRight'
/** Cuts 1–3 and 5–8. The second one is chosen, and the playhead is at its end. */
export const TWO_CUTS = [SECOND, 'i', SECOND, SECOND, 'o', SECOND, SECOND, 'i', SECOND, SECOND, SECOND, 'o']

export const panel = (page: Page) => page.getByRole('region', { name: 'Details' })
export const effects = (page: Page) => panel(page).getByRole('list').getByRole('listitem')
/** The names in the list, from top to bottom. */
export const names = (page: Page) => effects(page).locator('.t b').allTextContents()
export const row = (page: Page, name: string) =>
  effects(page).filter({ has: page.locator('.t b', { hasText: new RegExp(`^${name}$`) }) })
export const message = (page: Page) => page.getByRole('status')

export async function chooseWhole(page: Page) {
  await page.getByRole('button', { name: /^Whole clip, / }).click()
}

/** Presses the button of an effect, under More if it is there. */
export async function add(page: Page, name: string) {
  const button = panel(page).getByRole('group', { name: /^Add to / }).getByRole('button', { name, exact: true })
  if (!await button.isVisible()) await panel(page).getByRole('button', { name: 'More' }).click()
  await button.click()
}

export async function openRow(page: Page, name: string) {
  const button = row(page, name).locator('.t')
  if (await button.getAttribute('aria-expanded') === 'false') await button.click()
}

/** Types into a field of the open effect and leaves it with Enter. */
export async function type(page: Page, label: string, value: string) {
  const field = panel(page).getByLabel(label, { exact: true })
  await field.fill(value)
  await press(page, 'Enter')
}

/** Clicks something that asks for a file, and answers. Use `plainInput` first. */
export async function answerWith(page: Page, path: string, click: () => Promise<void>) {
  const asking = page.waitForEvent('filechooser')
  await click()
  await (await asking).setFiles(path)
}

/** As in browsers without Chrome's own picker, which a test can't answer. */
export async function plainInput(page: Page) {
  await page.addInitScript(() => Object.assign(window, { showOpenFilePicker: undefined }))
}

/** The script on the other tab. */
export async function script(page: Page): Promise<string> {
  await page.getByRole('tab', { name: 'Script' }).click()
  const text = await page.getByRole('region', { name: 'Script' }).textContent()
  await page.getByRole('tab', { name: 'Effects' }).click()
  return text!
}

export function makeTone(folder: string, name: string, seconds: number): string {
  const path = join(folder, name)
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=330:d=${seconds}`, path])
  return path
}

export function makePicture(folder: string, name: string, color: string): string {
  const path = join(folder, name)
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=${color}:s=200x100`, '-frames:v', '1', path])
  return path
}

export { expect }
