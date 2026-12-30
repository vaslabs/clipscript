/** Measures how long drawing takes, and that it works in a worker and at a smaller size. */
import { join } from 'node:path'
import type { Effect, Media, Project } from '../../src/model/project.ts'
import { run } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { match, text } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { cut, FONT, openStudio, projectOf, type Studio } from './rendering.ts'

const folder = temporaryFolder()
const media: Media[] = [{ ...match, id: 'wide', name: 'wide.mp4', duration: 3 }]
const path = join(folder.path, 'wide.mp4')
test.beforeAll(() => {
  folder.make()
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=60:d=3',
    '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', path])
})
test.afterAll(() => folder.remove())

const busy: Effect[] = [
  { id: 'z', type: 'zoom', amount: 1.5, position: 'right' },
  { id: 'h', type: 'shake', range: { start: 0, end: 3 }, strength: 0.05 },
  { id: 'v', type: 'vertical', fit: 'blur' },
  text('t', 'Skill issue, my friend', { animation: 'none' }),
]
const clips: [string, Effect[]][] = [
  ['busy', busy], ['plain', []], ['blur', [busy[2]!]],
  ['typewriter', [...busy.slice(0, 3), text('t', 'Skill issue, my friend '.repeat(3), { animation: 'typewriter' })]],
  ['gray and tape', [...busy, { id: 'g', type: 'black-and-white' }, { id: 'p', type: 'vhs', strength: 0.5 }]],
]

/** Milliseconds a frame, for many frames, waiting only once until all are really drawn. */
async function timeDrawing(given: Project, scale: number): Promise<number> {
  const { studio, font, recording } = globalThis as unknown as {
    studio: Studio; font: string; recording: Awaited<ReturnType<Studio['Recording']['open']>>
  }
  const plan = studio.planClip(given, 'c')
  const painter = new studio.Painter(plan, { font, images: new Map() })
  const context = new OffscreenCanvas(plan.width * scale, plan.height * scale)
    .getContext('2d', { alpha: false })!
  const pictures: ImageBitmap[] = []
  for await (const sample of recording.frames(0, 20)) pictures.push(await studio.pictureOf(sample!))
  const draw = (count: number) => {
    const start = performance.now()
    for (let i = 0; i < count; i++) painter.draw(context, i, pictures[i % pictures.length]!)
    context.getImageData(0, 0, 1, 1)
    return (performance.now() - start) / count
  }
  draw(10)
  const spent = draw(150)
  painter.close()
  for (const picture of pictures) picture.close()
  return spent
}

/** Milliseconds: `check` after every frame, and `problems` for a clip of ten minutes. */
async function timeChecks(given: Project): Promise<{ check: number; problems: number }> {
  const { studio, font } = globalThis as unknown as { studio: Studio; font: string }
  const plan = studio.planClip(given, 'c')
  const painter = new studio.Painter({ ...plan, frameCount: 36_000, frameAt: (n) => plan.frameAt(n % plan.frameCount) },
    { font, images: new Map() })
  const context = new OffscreenCanvas(plan.width, plan.height).getContext('2d', { alpha: false })!
  const picture = new OffscreenCanvas(1920, 1080)
  picture.getContext('2d')!.fillRect(0, 0, 1920, 1080)
  const frames = (check: boolean) => {
    const start = performance.now()
    for (let i = 0; i < 100; i++) {
      painter.draw(context, i, picture)
      if (check) painter.check(context)
    }
    if (!check) context.getImageData(0, 0, 1, 1)
    return (performance.now() - start) / 100
  }
  frames(true)
  const check = frames(true) - frames(false)
  const start = performance.now()
  painter.problems()
  return { check, problems: performance.now() - start }
}

test('a busy frame is drawn quickly', async ({ page }) => {
  await openStudio(page, { 'wide.mp4': path, font: FONT })
  await page.evaluate(async () => {
    const { studio } = globalThis as unknown as { studio: Studio }
    Object.assign(globalThis, {
      font: await studio.loadCaptionFont(await (await fetch('./font')).arrayBuffer()),
      recording: await studio.Recording.open(await (await fetch('./wide.mp4')).blob()),
    })
  })
  const spent: Record<string, number> = {}
  for (const [name, effects] of clips) {
    const project = projectOf({ name, parts: [cut('wide', 0, 3, effects)] }, media)
    for (const scale of [1, 0.5]) {
      const evaluated = await page.evaluate(
        `(${timeDrawing.toString()})(${JSON.stringify(project)}, ${scale})`) as number
      spent[`${name} ${scale}`] = evaluated
      console.log(`${name}, size ${scale}: ${evaluated.toFixed(2)} ms a frame`)
    }
  }
  const checks = await page.evaluate(
    `(${timeChecks.toString()})(${JSON.stringify(projectOf({ name: 'c', parts: [cut('wide', 0, 3, busy)] }, media))})`) as
    { check: number; problems: number }
  console.log(`check: ${checks.check.toFixed(2)} ms a frame; problems: ${checks.problems.toFixed(0)} ms for 10 minutes`)
  expect(checks.problems).toBeLessThan(process.env['CI'] ? 2000 : 500)
  // Far more than here, because GitHub's machines are slow and have no graphics card.
  expect(spent['busy 1']).toBeLessThan(process.env['CI'] ? 100 : 30)
})
