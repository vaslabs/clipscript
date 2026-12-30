/** Which frame of the finished clip shows a moment of the recording, and the other way round. */
import type { Place } from '../model/edit.ts'
import type { Clip, Effect, Id, Media } from '../model/project.ts'
import { finishPace, floorToMillisecond, joinedLengthOf, watchedAt } from '../model/time.ts'
import type { RenderPlan } from '../render/plan.ts'

/** A moment of a cut: which one, counted from 0, and the time in its recording. */
export type Moment = { index: number; at: number }

export const rateOf = ({ fps }: RenderPlan) => fps[0] / fps[1]

/** The first frame from `low` on, and before `high`, for which it is true, or `high`. */
function firstWhere(low: number, high: number, isTrue: (n: number) => boolean): number {
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (isTrue(middle)) high = middle
    else low = middle + 1
  }
  return low
}

const known = new WeakMap<RenderPlan, number[]>()
/** The first frame of each cut. */
export function firstsOf(plan: RenderPlan): number[] {
  let firsts = known.get(plan)
  if (firsts) return firsts
  firsts = [0]
  for (;;) {
    const from = firsts.at(-1)!
    const { part } = plan.frameAt(from)
    const next = firstWhere(from, plan.frameCount, (n) => plan.frameAt(n).part !== part)
    if (next === plan.frameCount) break
    firsts.push(next)
  }
  known.set(plan, firsts)
  return firsts
}

export function momentAt(plan: RenderPlan, n: number): Moment {
  const { part, sourceTime } = plan.frameAt(n)
  return { index: part, at: floorToMillisecond(sourceTime) }
}

/** The first frame of a cut that shows this moment or a later one. A cut's end is its last frame. */
export function frameIn(plan: RenderPlan, index: number, at: number): number {
  const firsts = firstsOf(plan)
  const from = firsts[index] ?? 0
  const end = firsts[index + 1] ?? plan.frameCount
  return Math.min(end - 1, firstWhere(from, end, (n) => plan.frameAt(n).sourceTime >= at - 1e-6))
}

/** A plan, and the ids of the cuts in it. */
export type Shown = { plan: RenderPlan; cuts: readonly Id[] }

/**
 * Where a frame is after an edit: at the same moment of the same cut, or the nearest that is left
 * of it. If the cut is gone, at the start of what took its place.
 */
export function keptFrame(before: Shown, n: number, { plan, cuts }: Shown): number {
  const { part, sourceTime } = before.plan.frameAt(Math.min(n, before.plan.frameCount - 1))
  const index = cuts.indexOf(before.cuts[part]!)
  const firsts = firstsOf(plan)
  if (index < 0) return firsts[Math.min(part, firsts.length - 1)]!
  // A slowed cut shows a picture several times. The same one of them, if that is still there.
  const same = n - firstsOf(before.plan)[part]! + firsts[index]!
  const now = same < plan.frameCount ? plan.frameAt(same) : null
  if (now?.part === index && Math.abs(now.sourceTime - sourceTime) < 1e-6) return same
  return frameIn(plan, index, floorToMillisecond(sourceTime))
}

/** The first and last frame that an effect can be seen or heard in, or null if it isn't there. */
export function framesOf(plan: RenderPlan, clip: Clip, media: readonly Media[], place: Place,
  id: Id): [number, number] | null {
  const index = clip.parts.findIndex((one) => one.id === place.partId)
  const effect = (place.partId ? clip.parts[index]?.effects : clip.finish)?.find((one) => one.id === id)
  if (!effect) return null
  const firsts = firstsOf(plan)
  const first = firsts[index] ?? 0
  const last = (index < 0 ? plan.frameCount : firsts[index + 1] ?? plan.frameCount) - 1
  const range = 'range' in effect ? effect.range : undefined
  if (range && place.partId)
    return seen(plan, effect, frameIn(plan, index, range.start), Math.max(first,
      range.end >= clip.parts[index]!.end ? last : frameIn(plan, index, range.end) - 1))
  if (range) {
    const pace = finishPace(clip, media)
    const frame = (at: number) => Math.ceil(watchedAt(pace, at) * rateOf(plan) - 1e-3)
    const end = range.end >= joinedLengthOf(clip, media) - 1e-3 ? last : frame(range.end) - 1
    return seen(plan, effect, Math.min(last, frame(range.start)), Math.min(last, end))
  }
  // It hardly shows at first, and its very last frame is black.
  if (effect.type === 'fade-out') {
    const from = plan.frameCount - Math.round(effect.length * rateOf(plan) * 0.75)
    return [Math.max(0, from), Math.max(0, last - 1)]
  }
  return [first, last]
}

/** Texts say on which frames they are, and rounding may be off by one or two. */
function seen(plan: RenderPlan, { type, id }: Effect, from: number, to: number): [number, number] {
  const has = (n: number) => n >= 0 && n < plan.frameCount
    && plan.frameAt(n).steps.some((one) => one.type === 'text' && one.id === id)
  if (type !== 'text') return [from, Math.max(from, to)]
  const near = [0, 1, 2, -1, -2]
  const start = near.map((by) => from + by).find((n) => has(n) && !has(n - 1))
  const end = near.map((by) => to + by).find((n) => has(n) && !has(n + 1))
  return [start ?? from, Math.max(start ?? from, end ?? to)]
}
