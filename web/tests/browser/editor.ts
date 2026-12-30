import type { Page } from '@playwright/test'
import { expect } from './fixtures.ts'

/** Opens a recording in the editor through the plain file input. */
export async function openRecording(page: Page, path: string) {
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(path)
  await expect(page.getByRole('button', { name: 'End cut' })).toBeVisible()
}

export async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key)
}

export const cuts = (page: Page) => page.getByRole('list', { name: 'Cuts, in the order they play' })
  .getByRole('listitem')

/** The exact times of the cuts, such as "00:01 – 00:02". The list itself shows tenths. */
export const cutTimes = (page: Page) => cuts(page).locator('.times-of').evaluateAll((all) =>
  all.map((one) => (one as HTMLElement).title))

export const clock = (page: Page) => page.getByLabel('Recording time. Type to jump')

export async function expectSaved(page: Page) {
  await expect(page.getByTestId('saved')).toHaveText('Saved in this browser')
}
