import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeRecording, run } from '../media.ts'
import { chooseWhole, effects, panel, plainInput, row } from './effecting.ts'
import { cuts, press } from './editor.ts'
import { expect, test } from './fixtures.ts'

let folder: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-effects-speed-'))
  makeRecording(join(folder, 'match.mkv'), 60)
})
test.afterAll(() => rmSync(folder, { recursive: true }))

/** 100 cuts, each with six effects. */
function busyProject(): string {
  const parts = Array.from({ length: 100 }, (_, i) => {
    const start = i / 2
    const range = { start: start + 0.1, end: start + 0.4 }
    const text = { type: 'text', position: 'bottom', animation: 'pop', size: 'default', color: '#ffffff', range }
    return { id: `p${i}`, mediaId: 'm', start, end: start + 0.5, effects: [
      { id: `s${i}`, type: 'slow', factor: 0.5 },
      { id: `z${i}`, type: 'zoom', amount: 2, position: 'left' },
      { id: `v${i}`, type: 'vertical', fit: 'center' },
      { id: `h${i}`, type: 'shake', range, strength: 0.03 },
      { ...text, id: `t${i}`, words: `A caption with some words in it, number ${i}` },
      { ...text, id: `u${i}`, words: `Another ${'long '.repeat(20)}${i}`, position: 'top' },
    ] }
  })
  const project = {
    format: 'clipscript-project', version: 1, id: 'busy', name: 'Busy',
    createdAt: '2026-12-30T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
    media: [{ id: 'm', kind: 'recording', name: 'match.mkv', size: 1, lastModified: 0, width: 1920,
      height: 1080 }],
    clips: [{ id: 'c', name: 'Clip 1', parts, finish: [{ id: 'f', type: 'fade-out', length: 1 }] }],
  }
  writeFileSync(join(folder, 'project.json'), JSON.stringify(project))
  run('zip', ['-q', '-j', join(folder, 'busy.zip'), join(folder, 'project.json'), join(folder, 'match.mkv')])
  return join(folder, 'busy.zip')
}

/** Does things in the page, and gives the longest wait until each was painted, and all long tasks. */
async function measure(page: Page, rounds: number, actions: [string, string, string][]) {
  return page.evaluate(async ({ times, todo }) => {
    const long: number[] = []
    const observer = new PerformanceObserver((list) =>
      long.push(...list.getEntries().map((entry) => Math.round(entry.duration))))
    observer.observe({ type: 'longtask' })
    // oxlint-disable-next-line consistent-function-scoping -- it runs in the page
    const painted = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    const slowest: Record<string, number> = {}
    for (let round = 0; round < times; round++) {
      for (const [name, kind, what] of todo) {
        await painted()
        const start = performance.now()
        if (kind === 'key') {
          const [key, ...held] = what.split('+').toReversed()
          document.body.dispatchEvent(new KeyboardEvent('keydown', {
            key: key!, bubbles: true, ctrlKey: held.includes('Control'), altKey: held.includes('Alt') }))
        } else if (kind === 'click') document.querySelector<HTMLElement>(what)!.click()
        else {
          const field = document.querySelector<HTMLInputElement>(what)!
          field.value = kind === 'slide' ? String(1 + (round % 9)) : `${field.value}a`
          field.dispatchEvent(new InputEvent('input', { bubbles: true }))
        }
        await painted()
        slowest[name] = Math.max(slowest[name] ?? 0, Math.round(performance.now() - start))
      }
    }
    await new Promise((resolve) => { setTimeout(resolve, 600) })
    observer.disconnect()
    return { slowest, long }
  }, { times: rounds, todo: actions })
}

test('100 cuts with six effects each stay quick', async ({ page }) => {
  await plainInput(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(busyProject())
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(cuts(page)).toHaveCount(100)
  await expect(effects(page)).toHaveCount(6)
  await page.waitForTimeout(2000)

  const results = []
  results.push(await measure(page, 6, [
    ['choose a cut', 'key', 'ArrowDown'], ['add text', 'key', 't'], ['undo', 'key', 'Control+z'],
    ['redo', 'key', 'Control+Shift+z'], ['move a cut', 'key', 'Alt+ArrowDown'], ['trim', 'key', ']'],
  ]))
  await row(page, 'Zoom').locator('.t').click()
  results.push(await measure(page, 12, [['slide', 'slide', '.fx input[type=range]']]))
  // So that nothing is measured that didn't happen.
  await expect(row(page, 'Zoom').locator('.t')).toContainText('3×')
  await effects(page).nth(4).locator('.t').click()
  await expect(panel(page).getByRole('textbox', { name: 'Words' })).toBeVisible()
  results.push(await measure(page, 12, [['type a letter', 'type', '.fx .wide']]))
  await expect(effects(page).nth(4)).toContainText('aaaaaaaaaaaa”')
  await chooseWhole(page)
  results.push(await measure(page, 5, [
    ['whole picture', 'click', '[aria-label=Picture] button:last-child'],
    ['original', 'click', '[aria-label=Shape] button:first-child'],
    ['vertical', 'click', '[aria-label=Shape] button:last-child'],
  ]))
  await page.getByRole('tab', { name: 'Script' }).click()
  await expect(page.getByRole('region', { name: 'Script' })).toContainText('number 99')
  await press(page, 'ArrowUp')
  results.push(await measure(page, 5, [['trim beside the script', 'key', ']'],
    ['choose beside the script', 'key', 'ArrowUp'], ['move beside the script', 'key', 'Alt+ArrowUp']]))

  const slowest = Object.assign({}, ...results.map((one) => one.slowest)) as Record<string, number>
  const long = results.flatMap((one) => one.long)
  console.log('slowest to painted, in ms:', slowest, 'tasks over 50 ms:', long)
  expect(Math.max(...Object.values(slowest))).toBeLessThan(100)
  expect(long).toEqual([])
})
