/* oxlint-disable unicorn/consistent-function-scoping, unicorn/require-post-message-target-origin --
   what runs in the page has to be written inside what is sent to it, and workers have no origin */
/** Compares frames drawn in Chrome with those of ./make-video.sh, effect by effect. */
import { statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Effect, Media, Position } from '../../src/model/project.ts'
import { planClip } from '../../src/render/plan.ts'
import { run } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { badge, match, text } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { type Case, compare, cut, FONT, makeVideo, openStudio, projectOf, type Rows, type Studio } from './rendering.ts'

const folder = temporaryFolder()
const media: Media[] = [
  { ...match, id: 'wide', name: 'wide.mp4', duration: 4 },
  { ...match, id: 'other', name: 'other.mkv', width: 1280, height: 720, fps: [30, 1], duration: 4 },
  { ...match, id: 'square', name: 'square.mp4', width: 720, height: 720, fps: [30, 1], duration: 4 },
  { ...badge, id: 'logo', name: 'logo.png', width: 400, height: 300 },
]
const files = Object.fromEntries(media.map(({ name }) => [name, join(folder.path, name)]))

test.beforeAll(() => {
  folder.make()
  for (const { kind, name, width, height, fps } of media) {
    if (kind === 'image') {
      // Half see-through, with a white frame.
      run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
        `color=red@0.5:s=${width}x${height},format=rgba,drawbox=c=white:t=20:replace=1`,
        '-frames:v', '1', files[name]!])
    } else {
      run('ffmpeg', ['-v', 'error', '-y',
        '-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:r=${fps![0]}:d=4`,
        '-f', 'lavfi', '-i', 'sine=d=4',
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
        ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'],
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-shortest', files[name]!])
    }
    expect(statSync(files[name]!).size).toBeGreaterThan(0)
  }
})
test.afterAll(() => folder.remove())

const zoom = (amount: number, position: Position = 'center'): Effect => ({ id: 'z', type: 'zoom', amount, position })
const vertical = (fit: 'blur' | Position): Effect => ({ id: 'v', type: 'vertical', fit })
const logo = (size: number, position: Position): Effect => ({ id: `l${position}`, type: 'logo', mediaId: 'logo', size, position })
const shake = (start: number, end: number): Effect => ({ id: 'h', type: 'shake', range: { start, end }, strength: 0.05 })
const fade: Effect = { id: 'f', type: 'fade-out', length: 0.5 }
const gray: Effect = { id: 'g', type: 'black-and-white' }
const vhs: Effect = { id: 'p', type: 'vhs', strength: 0.5 }
const slow: Effect = { id: 's', type: 'slow', factor: 0.4 }
const words = (animation: string, position: Position = 'bottom', more: object = {}) =>
  text(`t${animation}${position}`, 'Skill issue, my friend', { animation, position, ...more })

/** Each with the frames to look at. The cuts are half a second or more, at 60 fps. */
const cases: (Case & { frames: number[]; rows?: Rows })[] = [
  { name: 'plain', parts: [cut('wide', 1, 1.5)], frames: [0, 17] },
  { name: 'zoom', parts: [cut('wide', 1, 1.5, [zoom(2, 'right')])], frames: [3] },
  { name: 'zoom-far', parts: [cut('wide', 1, 1.5, [zoom(7.3, 'top-left')])], frames: [3] },
  { name: 'vertical-center', parts: [cut('wide', 1, 1.5)], finish: [vertical('center')], frames: [3] },
  { name: 'vertical-left', parts: [cut('wide', 1, 1.5)], finish: [vertical('left')], frames: [3] },
  { name: 'vertical-blur', parts: [cut('wide', 1, 1.5)], finish: [vertical('blur')], frames: [3, 20], rows: [0, 600] },
  { name: 'square-blur', parts: [cut('square', 1, 1.5)], finish: [vertical('blur')], frames: [3], rows: [0, 400] },
  { name: 'fit', parts: [cut('wide', 1, 1.2), cut('square', 1, 1.5), cut('other', 1, 1.5)], frames: [3, 20, 50] },
  { name: 'fit-tall', parts: [cut('wide', 1, 1.2, [vertical('blur')]), cut('other', 1, 1.5)], frames: [3, 20] },
  { name: 'black-and-white', parts: [cut('wide', 1, 1.5, [gray])], frames: [3] },
  { name: 'fade', parts: [cut('wide', 1, 2)], finish: [fade], frames: [20, 40, 50, 59] },
  { name: 'shake', parts: [cut('wide', 1, 2, [shake(1.2, 1.8)])], frames: [5, 12, 15, 22, 40] },
  { name: 'slow', parts: [cut('wide', 1.003, 1.5, [slow])], frames: [3, 40] },
  { name: 'logo', parts: [cut('wide', 1, 1.5)], finish: [logo(0.2, 'top-right'), logo(0.31, 'left'), logo(0.1, 'bottom')], frames: [3] },
  { name: 'logo-tall', parts: [cut('wide', 1, 1.5)], finish: [vertical('blur'), logo(0.33, 'bottom-right'), logo(0.2, 'top'), logo(0.15, 'center')], frames: [3] },
  ...['pop', 'fade-in', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'bounce', 'typewriter', 'none']
    .map((animation) => ({
      name: `text-${animation}`, parts: [cut('wide', 1, 2.5)],
      finish: [vertical('center'), words(animation)], frames: [4, 12, 87],
    })),
  { name: 'vhs', parts: [cut('wide', 1, 1.5)], finish: [vertical('center'), vhs], frames: [3, 20] },
  { name: 'text-looks', parts: [cut('wide', 1, 1.5)],
    finish: [words('none', 'top-left', { size: 'big', color: '#ffd400' }),
      words('none', 'right', { size: 'small', color: '#102030' })], frames: [3] },
  { name: 'text-then-zoom', parts: [cut('wide', 1, 1.5, [words('none', 'center'), zoom(1.7, 'left')])], frames: [3] },
  { name: 'text-then-blur', parts: [cut('wide', 1, 1.5, [words('none'), logo(0.2, 'top-left')])], finish: [vertical('blur')], frames: [3] },
  { name: 'text-then-gray', parts: [cut('wide', 1, 1.5, [words('none', 'center', { color: '#ff2020' }), gray])], frames: [3] },
  { name: 'fade-then-fit', parts: [cut('other', 1, 1.5), cut('square', 1, 1.5, [fade, words('none')])], frames: [20, 28] },
  { name: 'gray-then-fit', parts: [cut('other', 1, 1.5), cut('square', 1, 1.5, [words('none'), gray])], frames: [20] },
  { name: 'everything', parts: [
    cut('wide', 1, 1.7, [zoom(1.5, 'right'), shake(1.1, 1.6), vertical('blur'), words('pop', 'top')]),
    cut('square', 1, 2, [slow, gray, vertical('blur')])],
  finish: [logo(0.2, 'top-right'), words('bounce'), fade], frames: [4, 12, 30, 80, 175] },
]

test('every effect looks as it does from the command line', async ({ page }) => {
  test.setTimeout(600_000)
  await openStudio(page, { ...files, font: FONT })
  await page.evaluate(async () => {
    const { studio } = globalThis as unknown as { studio: Studio }
    const read = async (name: string) => (await fetch(`./${name}`)).arrayBuffer()
    Object.assign(globalThis, {
      font: await studio.loadCaptionFont(await read('font')),
      images: new Map([['logo', await createImageBitmap(new Blob([await read('logo.png')]))]]),
      recordings: new Map<string, unknown>(),
    })
  })
  const results: { name: string; frame: number; y: number; all: number; worst: number; light: number; detail: number }[] = []
  for (const one of cases) {
    const made = await makeVideo(folder.path, one, media)
    const project = projectOf(one, media)
    const pictures = await page.evaluate(async ({ project: given, frames }) => {
      const { studio, font, images, recordings } = globalThis as unknown as {
        studio: Studio; font: string; images: Map<string, ImageBitmap>
        recordings: Map<string, Awaited<ReturnType<Studio['Recording']['open']>>>
      }
      const plan = studio.planClip(given, 'c')
      const painter = new studio.Painter(plan, { font, images })
      const canvas = new OffscreenCanvas(plan.width, plan.height)
      const context = canvas.getContext('2d', { alpha: false })!
      const drawn: string[] = []
      for (const n of frames) {
        const { mediaId, sourceFrame } = plan.frameAt(n)
        let recording = recordings.get(mediaId)
        if (!recording) {
          const { name } = given.media.find(({ id }) => id === mediaId)!
          recording = await studio.Recording.open(await (await fetch(`./${name}`)).blob())
          recordings.set(mediaId, recording)
        }
        const picture = await studio.pictureOf((await recording.frame(sourceFrame))!)
        painter.draw(context, n, picture)
        picture.close()
        const png = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
        drawn.push(btoa(png.reduce((all, byte) => all + String.fromCharCode(byte), '')))
      }
      painter.close()
      return drawn
    }, { project, frames: one.frames })
    const paths = pictures.map((data, k) => {
      const path = test.info().outputPath(`${one.name}-${one.frames[k]}.png`)
      writeFileSync(path, Buffer.from(data, 'base64'))
      return path
    })
    const plan = planClip(project, 'c')
    expect(Math.max(...one.frames)).toBeLessThan(plan.frameCount)
    compare(made, one.frames, paths, plan, one.rows).forEach((alike, k) => {
      results.push({ name: one.name, frame: one.frames[k]!, ...alike })
      if (process.env['KEEP']) run('ffmpeg', ['-v', 'error', '-y', '-i', made, '-vf',
        `select=eq(n\\,${one.frames[k]})`, '-frames:v', '1', paths[k]!.replace('.png', '-made.png')])
    })
  }
  for (const { name, frame, y, all, worst, light, detail } of results)
    console.log(`${name.padEnd(18)} frame ${String(frame).padStart(3)}  brightness ${y.toFixed(4)}  all ${all.toFixed(4)}  worst ${worst.toFixed(3)}  light ${light.toFixed(2)}  detail ${detail.toFixed(2)}`)
  const wrong = results.filter(({ name, y, all, worst, light, detail }) => {
    // It only has to look similar. Without it, y is 0.33, the light 19 and the detail 0.6.
    if (name === 'vhs') return y < 0.45 || all < 0.6 || light > 12 || detail < 0.75 || detail > 1.3
    // Blurred by 3 pixels instead of 5 the detail is 1.12, and by 8 it is 0.56.
    if (cases.find((one) => one.name === name)!.rows && (detail < 0.7 || detail > 1.05)) return true
    // The worst square catches a caption or logo 2 pixels off, and the light a wrong shade.
    return Math.min(y, all) < 0.95 || worst < 0.88 || light > 5
  })
  expect(wrong).toEqual([])
})

test('a worker draws the same picture, and a small one is the same picture, only smaller', async ({ page }) => {
  await openStudio(page, { ...files, font: FONT })
  const project = projectOf(cases.at(-1)!, media)
  const { apart, small } = await page.evaluate(async (given) => {
    const load = async (name: string) => (await fetch(`./${name}`)).arrayBuffer()
    const [font, image, video] = [await load('font'), await load('logo.png'), await load('wide.mp4')]
    /** Runs in the page and, as text, in a worker. */
    async function draw(input: { font: ArrayBuffer; image: ArrayBuffer; video: ArrayBuffer; given: typeof given }, scale: number) {
      const { studio } = globalThis as unknown as { studio: Studio }
      const plan = studio.planClip(input.given, 'c')
      const family = await studio.loadCaptionFont(input.font.slice(0))
      const images = new Map([['logo', await createImageBitmap(new Blob([input.image]))]])
      const recording = await studio.Recording.open(new Blob([input.video]))
      const picture = await studio.pictureOf((await recording.frame(plan.frameAt(30).sourceFrame))!)
      const painter = new studio.Painter(plan, { font: family, images })
      const context = new OffscreenCanvas(plan.width * scale, plan.height * scale).getContext('2d', { alpha: false })!
      painter.draw(context, 30, picture)
      painter.close()
      return context.getImageData(0, 0, plan.width * scale, plan.height * scale)
    }
    const code = document.querySelector('script')!.textContent
    const url = URL.createObjectURL(new Blob([`${code}
      ${draw.toString()}
      onmessage = async ({ data }) => {
        try { postMessage(await draw(data, 1)) } catch (error) { postMessage(String(error)) }
      }`]))
    const worker = new Worker(url)
    const input = { font, image, video, given }
    const there = await new Promise<ImageData | string>((resolve) => {
      worker.addEventListener('message', ({ data }) => resolve(data))
      worker.postMessage(input)
    })
    if (typeof there === 'string') throw new Error(there)
    worker.terminate()
    const here = await draw(input, 1)
    const half = await draw(input, 0.5)
    const full = new OffscreenCanvas(here.width, here.height)
    full.getContext('2d')!.putImageData(here, 0, 0)
    const shrunk = new OffscreenCanvas(half.width, half.height).getContext('2d')!
    shrunk.imageSmoothingQuality = 'high'
    shrunk.drawImage(full, 0, 0, half.width, half.height)
    const difference = (a: ImageData, b: ImageData) =>
      a.data.reduce((sum, value, i) => sum + Math.abs(value - b.data[i]!), 0) / a.data.length
    return {
      apart: difference(there, here), small: difference(half, shrunk.getImageData(0, 0, half.width, half.height)),
    }
  }, project)
  console.log(`average difference: worker ${apart.toFixed(3)}, half size ${small.toFixed(2)} of 255`)
  expect(apart).toBeLessThan(0.1)
  expect(small).toBeLessThan(2)
})
