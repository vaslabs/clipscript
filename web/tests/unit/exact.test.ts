import { describe, expect, test } from 'vitest'
import { effectContext, updateMedia } from '../../src/model/edit.ts'
import { type Effect, type Media, newEffect, type Part, parseProject } from '../../src/model/project.ts'
import {
  cutLength, exactCuts, exactRange, floorToMillisecond, frameTime, joinedLength, joinedTime, scriptTime,
} from '../../src/model/time.ts'
import { planClip } from '../../src/render/plan.ts'
import { generateScript } from '../../src/script/generate.ts'
import { match, part, projectWith, text } from './samples.ts'

const mp4: Media = { ...match, name: 'match.mp4' }
const ntsc: Media = { ...match, fps: [60_000, 1001] }
const one = (parts: Part[], finish: Effect[] = [], media: Media[] = [match]) =>
  projectWith([{ id: 'c', name: 'C', parts, finish }], media)
const script = (...of: Parameters<typeof one>) => generateScript(one(...of), 'c')

describe('a cut is as long as its frames', () => {
  test.each<[string, Media, [number, number], [number, number]]>([
    ['whole and half seconds stay as they are', match, [1, 2.5], [1, 2.5]],
    ['an end that was rounded down', match, [1, 1.233], [1, 1.233333]],
    ['a start that was rounded down', match, [0.016, 0.2], [0.016, 0.199333]],
    ['any typed start is kept', match, [1.01, 1.5], [1.01, 1.493333]],
    ['.mkv keeps whole milliseconds, so frame 61 is at 1.017', match, [1, 1.018], [1, 1.033333]],
    ['and does not start before it', match, [1.017, 1.2], [1.017, 1.200333]],
    ['an .mp4 has started it by then', mp4, [1.017, 1.2], [1.017, 1.183667]],
    ['59.94 fps has no frame at whole seconds', ntsc, [1, 2], [1, 2.001]],
    ['up to the end', { ...match, duration: 12 }, [11.5, 12], [11.5, 12]],
    ['a length that stops a little early', { ...match, duration: 11.995 }, [11, 11.995], [11, 11.995]],
    ['sound that goes on a little longer', { ...match, duration: 12.005 }, [11, 12.005], [11, 12]],
  ])('%s', (_, media, [start, end], [first, last]) => {
    const exact = exactRange(part('p', start, end), [media])
    expect(exact.start).toBe(first)
    expect(exact.end).toBeCloseTo(last, 6)
  })
  test('without a frame rate it stays in milliseconds', () => {
    const { fps: _, ...unknown } = match
    expect(cutLength(part('p', 1.001, 1.2), [unknown])).toBe(0.199)
    expect(script([part('p', 1.001, 1.2)], [], [unknown])).toContain('(cut [00:01.001 00:01.2])')
  })
  test('the script, the plan and the shown length agree', () => {
    const frames = 14
    const starts = Array.from({ length: 30 }, (_, i) => i * 60)
    const project = one(starts.map((first) => part(`p${first}`,
      floorToMillisecond(frameTime(first, [60, 1])), floorToMillisecond(frameTime(first + frames, [60, 1])))))
    expect(joinedLength(project, 'c')).toBeCloseTo(7, 4)
    expect(planClip(project, 'c').frameCount).toBe(420)
    expect(generateScript(project, 'c')).toContain('(cut [00:29 00:29.233333])')
  })
  test('times are written with as many decimals as they need', () => {
    expect([1869, 1874.9, 0.199333, 59.9999996, 3903.05].map(scriptTime))
      .toEqual(['31:09', '31:14.9', '00:00.199333', '01:00', '65:03.05'])
  })
})

const at = (start: number, end: number) => text('t', 'Hi', { range: { start, end } })

// 14 frames at 0.8 are 17.5.
const slowly = (i: number, more: Effect[] = []) =>
  part(`p${i}`, i, i + 0.233, [{ id: `s${i}`, type: 'slow', factor: 0.8 }, ...more])

describe('a cut that ends half a frame into the clip', () => {
  const cuts = Array.from({ length: 15 }, (_, i) => slowly(i))
  test('is made a little shorter, so that no rate can turn it the other way', () => {
    const exact = exactCuts(one(cuts, [], [ntsc]).clips[0]!, [ntsc])
    for (const rate of [60_000 / 1001 * (1 - 6e-6), 60_000 / 1001 * (1 + 6e-6)]) {
      let total = 0
      for (const { watched } of exact) {
        total += watched
        expect(Math.abs(total * rate % 1 - 0.5)).toBeGreaterThan(0.015)
      }
    }
    // By less than a tenth of a frame, so the same frames are selected.
    exact.forEach(({ end }, i) => {
      const { end: usual } = exactRange(cuts[i]!, [ntsc])
      expect(usual - end).toBeLessThan(0.1 / 60)
      expect(usual - end).toBeGreaterThanOrEqual(0)
    })
  })
  test('and a fade as long as the cut still fits it', () => {
    const fade: Effect = { id: 'f', type: 'fade-out', length: 0.291 }
    const first = one([slowly(1, [fade])])
    const { watched } = exactCuts(first.clips[0]!, first.media)[0]!
    const written = /fade-out ([\d.]+)s/.exec(generateScript(first, 'c'))![1]
    expect(Number(written)).toBe(Math.min(0.291, watched))
  })
  test('and a moment after many of them is where the joined clock has it', () => {
    const { clips, media } = one(cuts)
    let before = 0
    exactCuts(clips[0]!, media).forEach(({ watched }, i) => {
      expect(joinedTime(clips[0]!, media, i, i)).toBeCloseTo(before, 9)
      expect(joinedTime(clips[0]!, media, i, i + 0.1)).toBeCloseTo(before + 0.125, 9)
      before += watched
    })
    // The end that people see may be a little after the exact one.
    expect(joinedTime(clips[0]!, media, 14, 14.233)).toBeLessThanOrEqual(before)
  })
  test('while other cuts keep their length', () => {
    const plain = one([part('a', 1, 2), part('b', 3, 3.233)])
    expect(exactCuts(plain.clips[0]!, plain.media).map((cut) => cut.length)).toEqual([1, 0.233333])
  })
})

describe('effects at the end', () => {
  test('of a cut last to its exact end', () => {
    expect(script([part('p', 0.016, 0.2, [at(0.1, 0.2)])])).toContain('"Hi" [00:00.1 00:00.199333]')
    expect(script([part('p', 1, 1.233, [at(1.1, 1.233)])])).toContain('"Hi" [00:01.1 00:01.233333]')
    expect(script([part('p', 1, 1.233, [at(1.1, 1.232)])])).toContain('"Hi" [00:01.1 00:01.232]')
  })
  test('that start after the last frame are on that frame', () => {
    const project = one([part('p', 0.001, 0.2, [at(0.19, 0.2)])])
    expect(generateScript(project, 'c')).toContain('"Hi" [00:00.167 00:00.184333]')
    const plan = planClip(project, 'c')
    const seen = Array.from({ length: plan.frameCount }, (_, n) => plan.frameAt(n).steps.length)
    expect(seen).toEqual([...Array.from({ length: 10 }, () => 0), 1])
  })
  test('of the clip last to its exact end', () => {
    const cuts = [1, 2, 3].map((i) => part(`p${i}`, i, i + 0.233))
    expect(script(cuts, [at(0.5, 0.699)])).toContain('"Hi" [00:00.5 00:00.699999]')
  })
  test('a new fade fits a cut that is shorter than its times say', () => {
    const project = one([part('p', 0.001, 0.2)])
    expect(newEffect('fade-out', effectContext(project, { clipId: 'c', partId: 'p' })))
      .toMatchObject({ length: 0.183 })
  })
})

test('a project from before lengths were exact still opens, and what is too long is shortened', () => {
  // Three cuts of 0.199 s, which are 11 frames each.
  const cuts = [1, 2, 3].map((i) => part(`p${i}`, i + 0.001, i + 0.2,
    [{ id: `f${i}`, type: 'fade-out', length: 0.199 }]))
  const saved = one(cuts, [text('t', 'Hi', { range: { start: 0, end: 0.597 } }),
    { id: 'f', type: 'fade-out', length: 0.597 }])
  const opened = parseProject(saved)
  expect(opened.clips[0]!.parts[0]!.effects).toMatchObject([{ length: 0.183 }])
  expect(opened.clips[0]!.finish).toMatchObject([{ range: { end: 0.549 } }, { length: 0.549 }])
  expect(parseProject(opened)).toEqual(opened)
  saved.clips[0]!.finish = [{ id: 'f', type: 'fade-out', length: 0.7 }]
  expect(() => parseProject(saved)).toThrow('at most')
})

test('learning the frame rate fits the effects to the exact length', () => {
  const { fps: _, ...unknown } = match
  const project = one([part('p', 0.001, 0.2, [{ id: 'f', type: 'fade-out', length: 0.199 }])], [], [unknown])
  const learnt = updateMedia(project, 'match', { fps: [60, 1] })
  expect(learnt.clips[0]!.parts[0]!.effects).toMatchObject([{ length: 0.183 }])
})
