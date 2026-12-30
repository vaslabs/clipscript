/**
 * Many cuts one after another must show exactly the frames that were marked. Every frame of the
 * video that the real command line makes is read back, and compared with what was marked and with
 * the plan that the preview and the export use.
 */
import { writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Effect, Media, Part } from '../../src/model/project.ts'
import {
  clipLength, floorToMillisecond, frameTime, joinedLength, type Rate, tidyNumber,
} from '../../src/model/time.ts'
import { planClip } from '../../src/render/plan.ts'
import { generateScript, ScriptProblem } from '../../src/script/generate.ts'
import { makeRecording, numbersIn } from '../media.ts'
import { match, projectWith, text } from '../unit/samples.ts'
import { temporaryFolder, tool } from './command-line.ts'
import { randomNumbers } from './random.ts'

const SECONDS = 24
const RATES: [name: string, Rate][] = [['60', [60, 1]], ['59.94', [60_000, 1001]],
  ['30', [30, 1]], ['29.97', [30_000, 1001]], ['23.976', [24_000, 1001]]]
const folder = temporaryFolder()
const files: Media[] = RATES.flatMap(([name, fps]) => ['mp4', 'mkv'].map((kind) => ({
  ...match, id: `${name}.${kind}`, name: `${name}.${kind}`, fps: [...fps] as [number, number],
  width: 320, height: 180, duration: SECONDS,
})))
/** Phones often count in these. ffmpeg then finds a rate that is a millionth off the real one. */
const fine = [files[2]!, files[8]!].map((file): Media =>
  ({ ...file, id: `fine-${file.id}`, name: `fine-${file.name}`, timescale: 90_000 }))
const all = [...files, ...fine]

beforeAll(async () => {
  for (const file of all) {
    const path = join(folder.path, file.name)
    makeRecording(path, SECONDS, file.fps!.join('/'), '320:180', file.timescale)
    const probe = await tool('run-python.sh', ['-c',
      'import sys; from pipeline.media import probe; print(probe(sys.argv[1]).duration)', path])
    file.duration = floorToMillisecond(Number(probe.output))
    expect(file.duration, probe.output).toBeGreaterThan(SECONDS - 0.1)
  }
}, 120_000)
afterAll(() => folder.remove())

type Cut = { file: Media; first: number; count: number; start?: number; end?: number; effects?: Effect[] }
const last = (id: string): Effect => text(id, 'End', { size: 'small' })
const slow = (factor: number, id = 's'): Effect => ({ id, type: 'slow', factor })

/** From the first frame until before the frame after the last, as the interface marks cuts. */
function parts(cuts: Cut[]): Part[] {
  return cuts.map(({ file, first, count, effects = [], ...typed }, i) => ({
    id: `p${i}`, mediaId: file.id, effects,
    start: typed.start ?? floorToMillisecond(frameTime(first, file.fps!)),
    end: typed.end ?? floorToMillisecond(frameTime(first + count, file.fps!)),
  }))
}
const marked = (cuts: Cut[]) =>
  cuts.flatMap(({ first, count }) => Array.from({ length: count }, (_, n) => first + n))

let made = 0
/** The frames in the real video, and in the plan. */
async function make(cuts: Cut[], finish: Effect[] = []) {
  const project = projectWith([{ id: 'c', name: 'C', parts: parts(cuts), finish }], all)
  const script = generateScript(project, 'c')
  const path = join(folder.path, `exact-${made++}`)
  writeFileSync(`${path}.clj`, script)
  const { ok, output } = await tool('make-video.sh', [`${path}.clj`, `${path}-made.mp4`])
  expect(ok, `${output}\n${script}`).toBe(true)
  const plan = planClip(project, 'c')
  return {
    script, project, shown: numbersIn(`${path}-made.mp4`, '320:180:0:0'),
    planned: Array.from({ length: plan.frameCount }, (_, n) => plan.frameAt(n).sourceFrame),
  }
}

function differences(expected: number[], shown: number[]) {
  const wrong = expected.flatMap((frame, n) =>
    frame === shown[n] ? [] : [`${n}: ${shown[n]} not ${frame}`])
  return { frames: shown.length, wrong: wrong.length, some: wrong.slice(0, 5) }
}

/**
 * Inside slow motion two frames can be equally near. In .mkv files and in .mp4 files with a fine
 * clock, rounded times or ffmpeg's own rate then decide. So the next frame of the recording may
 * be shown, or a change may come up to two frames of the clip early or late. The number of
 * frames has to be right.
 *
 * The most in 10 seeds (15 to 17 and 101 to 107) of the three tests with slow motion: 4.66% with
 * a fine clock (whole clip at 0.4 and 0.8, seed 104) and 0.29% in .mkv (seed 101). Reviews saw up
 * to 1.1%. An .mp4 with the usual clock had none, unless it was joined with others.
 */
const LIMITS = { fine: 0.05, mkv: 0.012, usual: 0 }
function strayed(kind: keyof typeof LIMITS, expected: number[], shown: number[]) {
  const { frames, wrong, some } = differences(expected, shown)
  const near = frames === expected.length && shown.every((frame, n) =>
    Math.abs(frame - expected[n]!) <= 1
    || expected.slice(Math.max(0, n - 2), n + 3).includes(frame))
  return near && wrong <= frames * LIMITS[kind] ? none(frames) : { frames, wrong, some }
}
const kindOf = (file: Media) =>
  fine.includes(file) ? 'fine' : extname(file.name) === '.mkv' ? 'mkv' : 'usual'
const none = (frames: number) => ({ frames, wrong: 0, some: [] })

// Chosen so that all milliseconds round the same way, which adds up the most.
test('100 cuts of 14 frames show exactly those', async () => {
  for (const [i, file] of files.entries()) {
    const room = Math.floor(23 * file.fps![0] / file.fps![1]) - 14
    const lost = ({ first, count }: Cut) => {
      const [start, end] = [first, first + count].map((one) => frameTime(one, file.fps!))
      return (end! - floorToMillisecond(end!) - start! + floorToMillisecond(start!)) * (i % 2 ? 1 : -1)
    }
    const cuts = Array.from({ length: room }, (_, first) => ({ file, first, count: 14 }))
      .toSorted((one, other) => lost(one) - lost(other)).slice(0, 100)
    const { shown, planned } = await make(cuts)
    expect.soft(differences(marked(cuts), shown), file.name).toEqual(none(1400))
    expect.soft(differences(planned, shown), file.name).toEqual(none(1400))
  }
}, 300_000)

test('20 cuts at times that a person types', async () => {
  for (const file of files.slice(0, 2)) {
    for (const [from, to, first, count] of [[0, 0.166, 0, 10], [0.016, 0.2, 1, 11]] as const) {
      const cuts = Array.from({ length: 20 }, (_, n) =>
        ({ file, first: n * 60 + first, count, start: n + from, end: n + to }))
      const { shown, planned } = await make(cuts)
      expect.soft(differences(marked(cuts), shown), `${file.name} ${to}`).toEqual(none(20 * count))
      expect.soft(differences(planned, shown), `${file.name} ${to}`).toEqual(none(20 * count))
    }
  }
}, 300_000)

test('random cuts of every length, marked on frames', async () => {
  const random = randomNumbers(14)
  for (const file of files) {
    const room = Math.floor(23 * file.fps![0] / file.fps![1])
    const cuts = Array.from({ length: 60 }, (): Cut => {
      const count = 2 + Math.floor(random() * 25)
      return { file, first: Math.floor(random() * (room - count)), count }
    })
    const { shown, planned } = await make(cuts)
    const total = marked(cuts)
    expect.soft(differences(total, shown), file.name).toEqual(none(total.length))
    expect.soft(differences(planned, shown), file.name).toEqual(none(total.length))
  }
}, 300_000)

test('typed times, slow motion and mixed frame rates are planned as they are made', async () => {
  const random = randomNumbers(15)
  const factors = [1, 0.5, 1, 0.8, 0.3, 1, 0.65]
  for (const first of files.filter((file) => extname(file.name) === '.mp4')) {
    for (const finish of [[], [slow(0.7, 'f')]]) {
      const cuts = Array.from({ length: 30 }, (_, i): Cut => {
        const start = Math.floor(random() * 22_000) / 1000
        const factor = factors[i % factors.length]!
        return {
          file: i ? files[Math.floor(random() * files.length)]! : first, first: 0, count: 0, start,
          end: tidyNumber(start + 0.15 + Math.floor(random() * 700) / 1000),
          effects: factor < 1 ? [slow(factor)] : [],
        }
      })
      const { shown, planned } = await make(cuts, finish)
      // Most of these cuts are from other files, half of them .mkv.
      expect.soft(strayed('mkv', planned, shown), first.name).toEqual(none(planned.length))
    }
  }
}, 300_000)

// The app keeps 60000/1001 for a file that ffmpeg says has 19001/317, so nothing may depend on it.
const uncertain = [files[2]!, files[3]!, files[9]!, ...fine]

test('slowed cuts that end between two frames go the same way for every rate', async () => {
  const random = randomNumbers(16)
  for (const file of uncertain) {
    for (const factors of [[0.8], [0.5], [0.8, 0.4, 1, 0.5, 0.64], [0.8, 0.3, 0.7, 0.9]]) {
      const cuts = Array.from({ length: 40 }, (_, i): Cut => {
        const factor = factors[i % factors.length]!
        return { file, first: Math.floor(random() * 400), effects: factor < 1 ? [slow(factor)] : [],
          count: factors.length === 1 ? 14 : 4 + Math.floor(random() * 20) }
      })
      const { shown, planned } = await make(cuts)
      expect.soft(strayed(kindOf(file), planned, shown), `${file.name} ${factors}`).toEqual(none(planned.length))
    }
  }
}, 300_000)

test('slow motion on the whole clip', async () => {
  const random = randomNumbers(17)
  for (const file of uncertain) {
    for (const factors of [[0.8], [0.5], [0.4, 0.8], [0.65, 0.9]]) {
      const cuts = Array.from({ length: 12 }, () =>
        ({ file, first: Math.floor(random() * 400), count: 4 + Math.floor(random() * 60) }))
      const { shown, planned } = await make(cuts, factors.map((factor, i) => slow(factor, `s${i}`)))
      expect.soft(strayed(kindOf(file), planned, shown), `${file.name} ${factors}`).toEqual(none(planned.length))
    }
  }
}, 300_000)

test('cuts to the end of a recording, and effects to the end of a cut or clip, are accepted', async () => {
  for (const file of all) {
    const end = file.duration!
    const cuts: Cut[] = [0.0663, 0.1, 0.5, 0.7003, 1].flatMap((back) =>
      [slow(0.7), null].map((slowly): Cut => {
        const start = floorToMillisecond(end - back - 0.05)
        const at = { start: floorToMillisecond(end - 0.002), end }
        return { file, first: 0, count: 0, start, end, effects: [
          { ...last('t'), range: { start, end } } as Effect, ...(slowly ? [slowly] : []),
          { ...last('u'), range: at } as Effect,
          { id: 'h', type: 'shake', range: at, strength: 0.03 }] }
      }))
    const project = projectWith([{ id: 'c', name: 'C', parts: parts(cuts), finish: [] }], all)
    const whole = floorToMillisecond(joinedLength(project, 'c'))
    project.clips[0]!.finish = [
      { ...last('v'), range: { start: whole - 0.002, end: whole } } as Effect,
      { id: 'f', type: 'fade-out', length: floorToMillisecond(clipLength(project, 'c')) }]
    const path = join(folder.path, `end-${file.id}.clj`)
    const script = generateScript(project, 'c')
    writeFileSync(path, script)
    const { ok, output } = await tool('check.sh', [path])
    expect(ok, `${output}\n${script}`).toBe(true)
  }
}, 120_000)

test('cuts of one frame at the clip\'s own rate, which the command line loses, are refused', async () => {
  const [sixty, thirty] = [files[0]!, files[4]!]
  const long = { file: thirty, first: 30, count: 10 }
  const short = { file: sixty, first: 100, count: 2 }
  for (const cuts of [[long, short, long], [long, long, short, short, long]]) {
    const at = cuts.indexOf(short)
    try {
      await make(cuts)
      expect.fail('it was not refused')
    } catch (error) {
      expect(error).toBeInstanceOf(ScriptProblem)
      expect((error as ScriptProblem).message).toMatch(`Cut ${at + 1} is too short.`)
      expect((error as ScriptProblem).message).toContain('30 fps')
      expect((error as ScriptProblem).at).toEqual({ partId: `p${at}` })
    }
  }
  // As the last cut it does no harm, and at its own rate it is two frames.
  expect((await make([long, long, short])).shown).toHaveLength(21)
  expect((await make([short, short, long])).shown).toHaveLength(24)
}, 60_000)
