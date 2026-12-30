import { describe, expect, test } from 'vitest'
import { planClip } from '../../src/render/plan.ts'
import type { Clip, Effect, Part } from '../../src/model/project.ts'
import { firstsOf, frameIn, framesOf, keptFrame, momentAt } from '../../src/ui/moments.ts'
import { goal, part, projectWith, text } from './samples.ts'

function planned(parts: Part[], finish: Effect[] = []) {
  const clip: Clip = { id: 'c', name: 'c', parts, finish }
  const project = projectWith([clip])
  return { clip, project, plan: planClip(project, 'c') }
}
const slow = (factor: number): Effect => ({ id: `s${factor}`, type: 'slow', factor })

describe('moments of the recording in the finished clip', () => {
  test('every frame leads to its moment, and that leads back to the first frame that shows it', () => {
    const { plan } = planned([part('a', 1, 2), part('b', 5.0166, 5.5, [slow(0.3)]), part('d', 1, 1.75)])
    expect(firstsOf(plan)).toEqual([0, 60, 157])
    for (let n = 0; n < plan.frameCount; n++) {
      const { index, at } = momentAt(plan, n)
      const back = frameIn(plan, index, at)
      expect(plan.frameAt(back).sourceFrame).toBe(plan.frameAt(n).sourceFrame)
      expect(back).toBeLessThanOrEqual(n)
      expect(plan.frameAt(back).part).toBe(plan.frameAt(n).part)
    }
  })
  test('the end of a cut is its last frame', () => {
    const { plan } = planned([part('a', 1, 2), part('b', 5, 6)])
    expect(frameIn(plan, 0, 2)).toBe(59)
    expect(frameIn(plan, 1, 6)).toBe(119)
    expect(frameIn(plan, 1, 0)).toBe(60)
  })
})

const shown = (...parts: Part[]) => ({ plan: planned(parts).plan, cuts: parts.map((one) => one.id) })

describe('the moment on screen after an edit', () => {
  const before = shown(part('a', 1, 3), part('b', 5, 8))
  test('is the same one, wherever its cut is now', () => {
    expect(keptFrame(before, 180, shown(part('a', 1, 2), part('b', 5, 8)))).toBe(120)
    expect(keptFrame(before, 180, shown(part('b', 5, 8), part('a', 1, 3)))).toBe(60)
    expect(keptFrame(before, 180, shown(part('a', 1, 3), part('b', 5, 8, [slow(0.5)])))).toBe(240)
    expect(keptFrame(before, 180, shown(part('b', 5, 8)))).toBe(60)
  })
  test('is the nearest one left, or the start of what took the place of its cut', () => {
    expect(keptFrame(before, 180, shown(part('a', 1, 3), part('b', 7, 8)))).toBe(120)
    expect(keptFrame(before, 180, shown(part('a', 1, 3), part('b', 5, 5.5)))).toBe(149)
    expect(keptFrame(before, 30, shown(part('b', 5, 8)))).toBe(0)
    expect(keptFrame(before, 180, shown(part('a', 1, 3), part('d', 9, 10)))).toBe(120)
    expect(keptFrame(before, 180, shown(part('a', 1, 3)))).toBe(0)
  })
  test('is exactly the same frame if nothing about it changed', () => {
    const slowed = shown(part('a', 1, 3), part('b', 5, 6, [slow(0.3)]))
    for (let n = 0; n < slowed.plan.frameCount; n++) expect(keptFrame(slowed, n, slowed)).toBe(n)
  })
})

const show = ({ clip, project, plan }: ReturnType<typeof planned>, id: string, partId?: string) =>
  framesOf(plan, clip, project.media, { clipId: 'c', ...(partId && { partId }) }, id)

describe('where an effect can be seen', () => {
  test('in a cut: its times, or all of the cut', () => {
    const at = planned([part('a', 1, 2, [text('all', 'A')]),
      part('b', 5, 7, [slow(0.5), text('some', 'B', { range: { start: 5.5, end: 6 } })])])
    expect(show(at, 'all', 'a')).toEqual([0, 59])
    const [from, to] = show(at, 'some', 'b')!
    const has = (n: number) => at.plan.frameAt(n).steps.some((one) => one.type === 'text')
    expect([has(from - 1), has(from), has(to), has(to + 1)]).toEqual([false, true, true, false])
    expect(show(at, 'gone', 'b')).toBeNull()
  })
  test('on the whole clip: by its own clock, also if all of it is slowed', () => {
    for (const finish of [[], [slow(0.5)]]) {
      const at = planned([part('a', 1, 2), part('b', 5, 7)],
        [...finish, text('t', 'A', { range: { start: 0.5, end: 1.5 } })])
      const [from, to] = show(at, 't')!
      const has = (n: number) => at.plan.frameAt(n).steps.some((one) => one.type === 'text')
      expect([has(from - 1), has(from), has(to), has(to + 1)]).toEqual([false, true, true, false])
    }
  })
  test('a fade: once it can be seen, and not its black last frame', () => {
    const project = goal()
    const plan = planClip(project, 'goal')
    const [from, to] = framesOf(plan, project.clips[0]!, project.media, { clipId: 'goal' }, 'f1')!
    expect(from).toBe(plan.frameCount - 45)
    expect(to).toBe(plan.frameCount - 2)
  })
})
