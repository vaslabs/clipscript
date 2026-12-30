import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { cropBox, cropProblem, cropShares } from '../../src/model/picture.ts'
import type { Effect, Media, Part, Project } from '../../src/model/project.ts'
import { type PlannedFrame, planClip, type Step } from '../../src/render/plan.ts'
import { generateScript, ScriptProblem } from '../../src/script/generate.ts'
import { makeRecording, numbersIn, run } from '../media.ts'
import { match, part, projectWith, text } from '../unit/samples.ts'
import { inParallel, makeMedia, temporaryFolder, tool } from './command-line.ts'
import { randomNumbers, randomProject } from './random.ts'

const folder = temporaryFolder()
let small: Media[] = []
const recordings: Media[] = ([
  ['sixty', 'sixty.mp4', [60, 1], 15360], ['stored', 'stored.mkv', [60, 1], 1000],
  ['thirty', 'thirty.mp4', [30, 1], 15360], ['ntsc', 'ntsc.mp4', [30000, 1001], 30000],
] as const).map(([id, name, fps, timescale]) =>
  ({ ...match, id, name, fps: [...fps], duration: 6, timescale }))

beforeAll(async () => {
  small = makeMedia(folder.path)
  for (const { name, fps } of recordings)
    makeRecording(join(folder.path, name), 6, fps!.join('/'))
  for (const { name, timescale } of recordings) {
    expect(run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=time_base',
      '-of', 'csv=p=0', join(folder.path, name)]).toString().trim()).toBe(`1/${timescale}`)
    // The page learns it from Mediabunny.
    const input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(join(folder.path, name)) })
    expect(await (await input.getPrimaryVideoTrack())!.getTimeResolution()).toBe(timescale)
    input.dispose()
  }
}, 60_000)
afterAll(() => folder.remove())

const cut = (mediaId: string, start: number, end: number, effects: Effect[] = []): Part =>
  ({ ...part(`${mediaId}${start}`, start, end, effects), mediaId })
const slow = (factor: number, id = 's'): Effect => ({ id, type: 'slow', factor })
const partSlow = (factor: number, start: number, end: number, id = 'p'): Effect =>
  ({ id, type: 'slow', factor, range: { start, end } })

function write(name: string, project: Project): string {
  const path = join(folder.path, `${name}.clj`)
  writeFileSync(path, generateScript(project, project.clips[0]!.id))
  return path
}

/** Makes the video with the real command line, and plans the same clip. */
async function make(name: string, parts: Part[], finish: Effect[] = []) {
  const project = projectWith([{ id: 'c', name, parts, finish }], recordings)
  const video = join(folder.path, `${name}-made.mp4`)
  const { ok, output } = await tool('make-video.sh', [write(name, project), video])
  expect(ok, output).toBe(true)
  const plan = planClip(project, 'c')
  return { video, plan, frames: Array.from({ length: plan.frameCount }, (_, n) => plan.frameAt(n)) }
}

const find = <T extends Step['type']>(frame: PlannedFrame, type: T) =>
  frame.steps.find((one): one is Extract<Step, { type: T }> => one.type === type)

/** The brightness of part of every frame, reduced to a few pixels. */
function brightness(video: string, crop: string, width: number, height: number): Uint8Array[] {
  const raw = run('ffmpeg', ['-v', 'error', '-i', video, '-an', '-fps_mode', 'passthrough',
    '-vf', `crop=${crop},scale=${width}:${height}:flags=area`, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
  const size = width * height
  return Array.from({ length: raw.length / size }, (_, n) => raw.subarray(n * size, (n + 1) * size))
}

/** Both leave the numbers readable. */
const weakShake: Effect = { id: 'w', type: 'shake', range: { start: 1.2, end: 1.8 }, strength: 0.005 }
const corner = text('c', '.', { position: 'top-left', size: 'small' })

/** Cuts at any millisecond, as people type them, with some slow motion. */
function typedCuts(seed: number, mediaId: string, factors: number[]): Part[] {
  const random = randomNumbers(seed)
  return factors.map((factor, i) => {
    const start = Math.floor(random() * 4000) / 1000
    const end = Math.floor((start + 0.3 + random()) * 1000) / 1000
    return { ...cut(mediaId, start, end, factor < 1 ? [slow(factor)] : []), id: `p${i}` }
  })
}

// ffmpeg counts in the ticks of each file, so cuts are also made at odd milliseconds and slowed
// to where a frame falls halfway between two others.
test('the same frames of the recording are shown, in the same number', async () => {
  const cases: [string, Part[], Effect[]?][] = [
    ['plain', [cut('sixty', 1, 1.5), cut('sixty', 3.116, 3.7), cut('sixty', 0, 0.025)]],
    ['uneven', [0, 1, 2, 3, 4].map((i) => cut('sixty', i + 0.007 * i, i + 0.007 * i + 0.341))],
    ['between', [cut('sixty', 1.01, 1.3), cut('sixty', 2.005, 2.3), cut('sixty', 3.012, 3.3)]],
    ['stored', [cut('stored', 1.016, 1.5), cut('stored', 3.116, 3.7), cut('stored', 5.5, 6)]],
    ['slow', [0.5, 0.25, 0.1, 0.9].map((factor, i) => cut('sixty', i + 0.516, i + 0.8, [slow(factor)]))],
    ['thirds', [0.333333, 0.7, 0.99].map((factor, i) => cut('sixty', i + 0.51, i + 0.9, [slow(factor)]))],
    ['slower', [cut('sixty', 1, 1.4, [slow(0.6)]), cut('sixty', 2, 2.4)], [slow(0.5, 'f')]],
    ['rates', [cut('sixty', 1, 1.5), cut('thirty', 2.01, 2.6), cut('ntsc', 3.1, 3.7, [slow(0.5)])]],
    ['down', [cut('thirty', 1, 1.5), cut('sixty', 2.01, 2.6), cut('ntsc', 3.1, 3.7)]],
    ['ntsc', [cut('ntsc', 1.001, 2), cut('ntsc', 3.333, 4.1, [slow(0.35)]), cut('sixty', 1, 2)]],
    ['odd-start', [cut('sixty', 4.227, 4.7, [slow(0.3)]), cut('stored', 4.227, 4.7, [slow(0.3)])]],
    ['slow-slow', [cut('sixty', 1, 1.7, [slow(0.5), slow(0.7, 'b')]),
      cut('stored', 2.013, 2.7, [slow(0.7), slow(0.9, 'b')])]],
    ['part-slow', [cut('sixty', 1, 2, [partSlow(0.5, 1.3, 1.6)]), cut('sixty', 3, 3.3)]],
    ['part-slow-start', [cut('sixty', 1.007, 2, [partSlow(0.35, 1.007, 1.4)]), cut('stored', 3, 3.3)]],
    ['part-slow-end', [cut('stored', 1.013, 2, [partSlow(0.7, 1.411, 2)]), cut('sixty', 3, 3.3)]],
    ['part-slow-twice', [cut('sixty', 1, 2, [partSlow(0.5, 1.1, 1.3), partSlow(0.25, 1.603, 1.8, 'q')])]],
    ['part-slow-overlap', [cut('stored', 1, 2, [partSlow(0.5, 1.1, 1.5), partSlow(0.6, 1.307, 1.8, 'q')])]],
    ['part-slow-more', [cut('sixty', 1, 2, [partSlow(0.8, 1.2, 1.7), slow(0.7)])]],
    ['part-slow-ntsc', [cut('ntsc', 1.001, 2.2, [partSlow(0.3, 1.333, 1.9)]), cut('sixty', 1, 1.3)]],
    ['part-slow-rate', [cut('thirty', 1, 1.3), cut('sixty', 1, 2, [partSlow(0.8, 1.35, 1.65)])]],
    ['slow-slow-finish', [cut('sixty', 1, 1.7)], [slow(0.5), slow(0.7, 'b')]],
    ['eight', [cut('sixty', 1, 2, [slow(0.8)]), cut('stored', 2, 3, [slow(0.8)]),
      cut('stored', 3.017, 4, [slow(0.8)])]],
    ['eight-ntsc', [cut('ntsc', 1, 2.5, [slow(0.8)]), cut('ntsc', 3, 4, [slow(0.4)])]],
    ['eight-finish', [cut('sixty', 1, 2), cut('stored', 2, 3)], [slow(0.8)]],
    ['eight-finish-ntsc', [0, 1, 2, 3].map((i) => cut('ntsc', i + 0.1, i + 0.77)), [slow(0.8)]],
    ['shake-slow-frames', [cut('sixty', 1.007, 2, [weakShake, slow(0.8)]),
      cut('stored', 1.013, 2, [weakShake, slow(0.7)])]],
    ['text-slow-frames', [cut('stored', 1.007, 2, [corner, slow(0.8)]),
      cut('ntsc', 1.013, 2, [corner, slow(0.7)])]],
    ...[0.35, 0.5, 0.6, 0.7, 0.8, 1].flatMap((finish, i): [string, Part[], Effect[]][] =>
      ['sixty', 'stored', 'ntsc'].map((id, k) => [`typed-${id}-${finish}`,
        typedCuts(i * 3 + k, id, [0.5, 0.8, 0.3, 1, 0.65, 0.9]), finish < 1 ? [slow(finish, 'f')] : []])),
  ]
  // Recordings of different rates and clocks, in every order.
  const ids = ['sixty', 'ntsc', 'stored', 'thirty', 'ntsc', 'sixty', 'thirty', 'stored']
  const mixed = [21, 22, 23, 24, 25, 26].flatMap((seed) => ids.flatMap((id, i) =>
    typedCuts(seed * 10 + i, id, [1, [0.8, 1, 0.5, 1][i % 4]!]).map((one) => ({ ...one, id: `${seed}${i}${one.id}` }))))
  for (const first of ['sixty', 'thirty', 'ntsc'])
    cases.push([`mixed-${first}`, [cut(first, 0.5, 1), ...mixed]])
  const results = await inParallel(cases, async ([name, parts, finish]) => {
    const { video, frames } = await make(name, parts, finish)
    return { name, shown: numbersIn(video, '1920:1080:0:0'), planned: frames.map((one) => one.sourceFrame) }
  })
  for (const { name, shown, planned } of results) {
    const wrong = planned.flatMap((frame, n) =>
      frame === shown[n] ? [] : [`${n}: ${frame} not ${shown[n]}`]).slice(0, 60)
    expect.soft({ name, count: planned.length, wrong }).toEqual({ name, count: shown.length, wrong: [] })
  }
}, 120_000)

const caption = ([start, end]: [number, number]) => text('t', 'MMMMMMMMMM', {
  range: { start, end }, position: 'top', size: 'small', animation: 'fade-in',
})

test('captions appear, fade in and leave on the same frames', async () => {
  const cases: [string, Part[], Effect[]?][] = [
    ['text', [cut('sixty', 1, 2.5, [caption([1.4, 2.3])])]],
    ['text-late', [cut('sixty', 1.007, 2.5, [caption([1.4, 2.5])])]],
    ['text-before-slow', [cut('sixty', 1, 2, [caption([1.3, 1.9]), slow(0.5)])]],
    ['text-after-slow', [cut('sixty', 1, 2, [slow(0.5), caption([1.3, 1.9])])]],
    ['text-between-slows', [cut('sixty', 1, 2, [slow(0.5), caption([1.3, 1.9]), slow(0.7, 'b')])]],
    ['text-after-part-slow', [cut('sixty', 1, 2, [partSlow(0.5, 1.2, 1.5), caption([1.3, 1.9])])]],
    ['text-before-part-slow', [cut('sixty', 1, 2, [caption([1.3, 1.9]), partSlow(0.5, 1.2, 1.5)])]],
    ['text-joined', [cut('sixty', 1, 2), cut('ntsc', 3, 4)], [caption([0.7, 1.6])]],
    ['text-rate', [cut('sixty', 1, 1.5), cut('thirty', 3, 4, [caption([3.31, 3.8])])]],
  ]
  const problems = (await inParallel(cases, async ([name, parts, finish]) => {
    const { video, frames } = await make(name, parts, finish)
    // The caption is in the grid's first row, which is black in the recording.
    const light = brightness(video, '640:40:640:78', 64, 4)
      .map((few) => few.reduce((sum, one) => sum + one, 0) / few.length)
    expect(light.length).toBe(frames.length)
    const [dark, full] = [Math.min(...light), Math.max(...light)]
    expect(full - dark).toBeGreaterThan(60)
    return light.flatMap((one, n) => {
      const step = find(frames[n]!, 'text')
      const share = !step ? 0 : Math.max(0, Math.min(1, step.elapsed / Math.min(0.5, step.duration * 0.6),
        (step.duration - step.elapsed) / Math.min(0.25, step.duration * 0.2)))
      const seen = (one - dark) / (full - dark)
      return Math.abs(seen - share) < 0.03 ? [] : [`${name}, frame ${n}: ${seen}, planned ${share}`]
    })
  })).flat()
  expect(problems).toEqual([])
}, 120_000)

const shake = (start: number, end: number): Effect =>
  ({ id: 'h', type: 'shake', range: { start, end }, strength: 0.05 })

const zoom = (start: number, end: number): Effect =>
  ({ id: 'z', type: 'zoom', amount: 1.1, position: 'left', range: { start, end } })

test('fades, shakes and timed zooms have the same strength on every frame', async () => {
  const fade: Effect = { id: 'f', type: 'fade-out', length: 0.6 }
  const cases: [string, Part[], Effect[]?][] = [
    ['fade', [cut('sixty', 1, 2)], [fade]],
    ['fade-late', [cut('sixty', 1.007, 2, [fade]), cut('sixty', 3, 3.2)]],
    ['fade-slow', [cut('sixty', 1, 2, [fade, slow(0.5)])]],
    ['zoom', [cut('sixty', 1, 2, [zoom(1.3, 1.7)])]],
    ['zoom-late', [cut('sixty', 1.007, 2, [zoom(1.3, 1.608)])]],
    ['zoom-to-the-end', [cut('sixty', 1.013, 2, [zoom(1.3, 2)]), cut('sixty', 3, 3.2)]],
    ['zoom-slow', [cut('sixty', 1, 2, [zoom(1.3, 1.6), slow(0.5)])]],
    ['zoom-slowed-before', [cut('sixty', 1, 2, [slow(0.4), zoom(1.303, 1.61)])]],
    ['zoom-part-slowed', [cut('sixty', 1, 2, [partSlow(0.4, 1.2, 1.5), zoom(1.303, 1.71)])]],
    ['zoom-rate', [cut('sixty', 1, 1.2), cut('ntsc', 3, 4, [zoom(3.2, 3.9)])]],
    ['zoom-twice', [cut('sixty', 1, 2, [zoom(1.1, 1.3), { ...zoom(1.6, 1.8), id: 'y' } as Effect])]],
    ['shake', [cut('sixty', 1, 2)], [shake(0.3, 0.8)]],
    ['shake-late', [cut('sixty', 1.007, 2, [shake(1.3, 1.9)])]],
    ['shake-late-more', [cut('sixty', 1.013, 2, [shake(1.3, 1.9)])]],
    ['shake-slow', [cut('sixty', 1, 2, [shake(1.3, 1.6), slow(0.5)])]],
    ['shake-part-slowed', [cut('sixty', 1, 2, [partSlow(0.4, 1.2, 1.5), shake(1.303, 1.71)])]],
    ['shake-rate', [cut('sixty', 1, 1.2), cut('ntsc', 3, 4, [shake(3.2, 3.9)])]],
  ]
  const problems = (await inParallel(cases, async ([name, parts, finish]) => {
    const { video, frames } = await make(name, parts, finish)
    // The first digit's square is white in row 2 or, swapped, in row 6. Its left edge is at 240.
    const lines = [2, 6].map((row) => brightness(video, `480:2:0:${row * 120 + 58}`, 480, 1))
    expect(lines[0]!.length).toBe(frames.length)
    return frames.flatMap((frame, n) => {
      const line = lines[frame.sourceFrame % 2 ? 0 : 1]![n]!
      const from = find(frame, 'shake')?.from ?? find(frame, 'crop')?.from ?? { x: 0, width: 1920 }
      const edge = (240 - from.x) * 1920 / from.width
      const light = find(frame, 'fade')?.brightness ?? 1
      const seen = line[Math.round(edge) + 40]! / 255
      const at = line.findIndex((one) => one > 127)
      return Math.abs(seen - light) < 0.03 && (light < 1 || Math.abs(at - edge) < 1.6) ? []
        : [`${name}, frame ${n}: brightness ${seen}, planned ${light}; edge ${at}, planned ${edge}`]
    })
  })).flat()
  expect(problems).toEqual([])
}, 120_000)

test('crops keep the same pixels, whatever the size and the numbers', async () => {
  const random = randomNumbers(31)
  const share = (most: number) => Number((random() * most).toFixed(1 + Math.floor(random() * 6)))
  const cases = Array.from({ length: 5000 }, () => {
    const size = { width: 64 + 2 * Math.floor(random() * 2000), height: 64 + 2 * Math.floor(random() * 1200) }
    const [width, height] = [share(1), share(1)]
    return { size, ...cropShares({ width, height, left: share(1 - width), top: share(1 - height) }) }
  })
  // Halves of a pixel pair, which rounding could take either way.
  for (let n = 1; n < 160; n += 2)
    cases.push({ size: { width: 320, height: 320 }, left: 0, top: n / 320, width: (320 - n) / 320, height: (320 - n) / 320 })
  const { ok, output } = await tool('run-python.sh', [join(import.meta.dirname, 'crops.py')], undefined, JSON.stringify(cases))
  expect(ok, output).toBe(true)
  const theirs = JSON.parse(output) as (number[] | null)[]
  expect(theirs.filter((one) => one !== null).length).toBeGreaterThan(3000)
  expect(cases.map(({ size, ...crop }) => {
    const { x, y, width, height } = cropBox(crop, size)
    return cropProblem(crop, size) ? null : [x, y, width, height]
  })).toEqual(theirs)
})

test('50 random clips have the same size, frames, crops and sound', async () => {
  const random = randomNumbers(9)
  const projects: Project[] = []
  const paths: string[] = []
  while (projects.length < 50) {
    const project = randomProject(random, small)
    try {
      paths.push(write(`random-${projects.length}`, project))
      projects.push(project)
    } catch (error) {
      // A caption that doesn't fit is refused before there is anything to plan.
      if (!(error instanceof ScriptProblem)) throw error
    }
  }
  const answer = await tool('run-python.sh', [join(import.meta.dirname, 'graph.py'), ...paths])
  expect(answer.ok, answer.output).toBe(true)
  const facts = JSON.parse(answer.output) as
    { size: number[]; frames: number[]; whole: number; crops: string[]; sound: boolean }[]
  projects.forEach((project, i) => {
    const clip = project.clips[0]!
    const plan = planClip(project, clip.id)
    const expected = facts[i]!
    const note = generateScript(project, clip.id)
    expect([plan.width, plan.height], note).toEqual(expected.size)
    expect(plan.sound.hasSound, note).toBe(expected.sound)
    if (clip.finish.some((one) => one.type === 'slow')) expect(plan.frameCount, note).toBe(expected.whole)
    const joined = planClip({ ...project, clips: [{ ...clip, finish: [] }] }, clip.id)
    const counts = clip.parts.map(() => 0)
    for (let n = 0; n < joined.frameCount; n++) counts[joined.frameAt(n).part]!++
    // A cut's count comes after those of the slow motion inside it.
    let at = -1
    const inJoin = clip.parts.map(({ effects }) =>
      expected.frames[at += effects.filter((one) => one.type === 'slow').length + 1])
    expect(counts, note).toEqual(inJoin)
    const crops = new Set<string>()
    for (let n = 0; n < plan.frameCount; n++) {
      for (const step of plan.frameAt(n).steps) {
        const box = step.type === 'crop' ? step.from : step.type === 'blur' ? step.back : null
        if (box) crops.add([box.width, box.height, box.x, box.y].join(':'))
      }
    }
    // ffmpeg itself moves crops to even places.
    const placed = expected.crops.map((one) =>
      one.split(':').map((value, k) => k < 2 ? Number(value) : Number(value) & ~1).join(':'))
    expect([...crops].toSorted(), note).toEqual([...new Set(placed)].toSorted())
  })
}, 60_000)
