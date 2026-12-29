/** Chrome measures text itself, so its captions are compared with Python's here. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'vite'
import { askPython, CASES } from '../reference/captions.ts'
import { ROOT } from '../reference/command-line.ts'
import { expect, test } from './fixtures.ts'

type Captions = typeof import('../../src/render/caption.ts')

test('Chrome breaks lines as Python does, and puts captions in the same place', async ({ page }) => {
  const built = await build({
    configFile: false, logLevel: 'error',
    build: {
      write: false,
      lib: { entry: join(ROOT, 'web/src/render/caption.ts'), formats: ['iife'], name: 'captions' },
    },
  })
  const [output] = Array.isArray(built) ? built : [built]
  if (!output || !('output' in output)) throw new Error('nothing was built')
  await page.goto('about:blank')
  await page.addScriptTag({ content: output.output[0].code })
  const font = readFileSync(join(ROOT, 'assets/fonts/Montserrat-Bold.otf')).toString('base64')

  const ours = await page.evaluate(async ({ cases, data }) => {
    const { layoutCaption, canvasMeasure } = (globalThis as unknown as { captions: Captions }).captions
    const face = new FontFace('Caption', Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))
    document.fonts.add(await face.load())
    const measure = canvasMeasure(new OffscreenCanvas(1, 1).getContext('2d')!, 'Caption')
    return cases.map(({ effect, width, height }) => layoutCaption(effect, width, height, measure))
  }, { cases: CASES, data: font })

  const { layouts } = await askPython(CASES, [], false)
  const otherLines: string[] = []
  let worst = 0
  CASES.forEach(({ width, height, effect }, i) => {
    const [mine, python] = [ours[i]!, layouts[i]!]
    const about = `${width}x${height} ${effect.size} ${effect.position}`
    const lines = python.lines.map(([text]) => text)
    if (JSON.stringify(mine.lines.map((line) => line.text)) !== JSON.stringify(lines))
      otherLines.push(`${about}: ${JSON.stringify([mine.lines.map((line) => line.text), lines])}`)
    for (const side of ['x', 'y', 'width', 'height'] as const)
      worst = Math.max(worst, Math.abs(mine[side] - python[side]) / Math.min(width, height))
  })
  test.info().annotations.push({ type: 'largest difference', description: `${worst}` })
  console.log(`${CASES.length} captions, largest difference ${(worst * 100).toFixed(2)}%`)
  expect(otherLines).toEqual([])
  expect(worst).toBeLessThan(0.02)
})
