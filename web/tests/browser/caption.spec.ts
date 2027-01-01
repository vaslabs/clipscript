/** Chrome measures text itself, so its captions are compared with Python's here. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'vite'
import { FONTS } from '../../src/model/fonts.ts'
import { TEXT_SIZES } from '../../src/model/project.ts'
import { askPython, caption, type Case, CASES } from '../reference/captions.ts'
import { ROOT } from '../reference/command-line.ts'
import { randomNumbers } from '../reference/random.ts'
import { expect, test } from './fixtures.ts'
import { openStudio } from './rendering.ts'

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

const FILES = { narrow: 'FiraSansExtraCondensed-Bold.ttf', comic: 'ComicRelief-Bold.ttf',
  classic: 'Literata-Bold.ttf', retro: 'PressStart2P-Regular.ttf' }

for (const font of FONTS) test(`so it does in ${font}, and what fits is the same`, async ({ page }) => {
  const random = randomNumbers(20270101)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const words = ('What a save by the goalkeeper AVATAR To "11" 1.5 Très Ещё гол je j il Wow! a I // office '
    + 'Type Yo, (j) waffle ΓΚΟΛ Τι απόκρουση Γιάννης ΤΑΥΤΑ Ώρα').split(' ')
  const near = Array.from({ length: 300 }, (): Case => {
    const [width, height] = pick([[160, 90], [90, 160], [96, 54], [120, 120]] as const)
    const count = 1 + Math.floor(random() * width * height / (font === 'retro' ? 300 : 180))
    return { width, height, effect: caption(Array.from({ length: count }, () => pick(words)).join(' '),
      { size: pick(TEXT_SIZES), font }) }
  })
  const usual = CASES.filter((_, i) => i % 3 === 0)
    .map((one): Case => ({ ...one, effect: { ...one.effect, font } }))
  const cases = [...usual, ...near]
  await openStudio(page, { font: join(ROOT, 'assets/fonts', FILES[font]) })
  const ours = await page.evaluate(async ({ given, name }) => {
    const { studio } = globalThis as unknown as { studio: typeof import('./render-page.ts') }
    const family = await studio.loadCaptionFont(await (await fetch('./font')).arrayBuffer(), name)
    const measure = studio.canvasMeasure(new OffscreenCanvas(1, 1).getContext('2d')!, family)
    return given.map(({ effect, width, height }) => {
      if (!studio.captionFits(effect, width, height)) return null
      try { return studio.layoutCaption(effect, width, height, measure) } catch (error) { return String(error) }
    })
  }, { given: cases, name: font })
  const { layouts } = await askPython(cases, [], false)
  let [worst, careful, lines, sizes] = [0, 0, 0, 0]
  const wrong: unknown[] = []
  cases.forEach(({ width, height, effect }, i) => {
    const [mine, python] = [ours[i]!, layouts[i]!]
    if (python.error) {
      if (mine !== null) wrong.push([effect.words, width, height, effect.size, python.error])
      return
    }
    if (mine === null) { careful++; return }
    if (typeof mine === 'string') { wrong.push([effect.words, mine]); return }
    if (JSON.stringify(mine.lines.map((line) => line.text)) !== JSON.stringify(python.lines.map(([text]) => text))) {
      // In tiny frames a line may be a fraction of a pixel too long in one of them.
      if (i < usual.length) wrong.push([effect.words, width, height, mine.lines, python.lines])
      else lines++
      return
    }
    // One that fills the width to the pixel may be a step smaller in one of them.
    if (mine.size !== python.size) {
      if (Math.floor(Math.max(mine.size, python.size) * 0.92) !== Math.min(mine.size, python.size))
        wrong.push([effect.words, width, height, mine.size, python.size])
      if (i < usual.length) sizes++
      return
    }
    if (i < usual.length) for (const side of ['x', 'y', 'width', 'height'] as const)
      worst = Math.max(worst, Math.abs(mine[side] - python[side]) / Math.min(width, height))
  })
  const refused = layouts.filter(({ error }) => error).length
  console.log(`${font}: ${refused} refused, ${careful} only by us, ${lines} tiny ones with other lines, ${sizes} a step smaller, largest difference ${(worst * 100).toFixed(2)}%`)
  expect(wrong).toEqual([])
  expect(refused).toBeGreaterThan(5)
  expect(careful).toBeLessThan(90)
  expect(lines).toBeLessThan(12)
  expect(sizes).toBeLessThan(4)
  expect(worst).toBeLessThan(0.02)
})
