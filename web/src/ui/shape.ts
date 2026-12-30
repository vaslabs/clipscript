/** The shape of the whole clip. It is written into every cut, and each keeps its own side. */
import { changeEffect, setShape } from '../model/edit.ts'
import type { Clip, Effect, Id, Position, Project } from '../model/project.ts'
import type { Fit } from '../model/picture.ts'
import { count } from './words.ts'

const verticalIn = (effects: readonly Effect[]) =>
  effects.findLast((one): one is Extract<Effect, { type: 'vertical' }> => one.type === 'vertical')
const sideOf = (fit: Fit | undefined) => fit === 'blur' ? undefined : fit

/** The sides that cuts had before they lost them. Kept until the page is closed. */
const sides = new Map<Id, Position>()

const clipIn = (from: Project, id: Id): Clip => from.clips.find((one) => one.id === id)!
/** One for the whole clip, which comes after a crop that cuts can't take, counts for cuts without their own. */
const fitsIn = ({ parts, finish }: Clip) =>
  parts.map(({ effects }) => (verticalIn(effects) ?? verticalIn(finish))?.fit)

/** `vertical` gives a shape only to the cuts without one. The other two change the picture. */
export type Shaping = 'vertical' | 'center' | 'blur' | 'original'

export function shaped(from: Project, id: Id, to: Shaping): Project {
  if (to === 'original') return setShape(from, id, null)
  const fits = fitsIn(clipIn(from, id))
  const { parts, finish } = clipIn(from, id)
  const usual = (verticalIn(finish)?.fit ?? fits.find((one) => one !== undefined)) === 'blur' ? 'blur' : 'center'
  let next = setShape(from, id, to === 'vertical' ? usual : to)
  // It comes after a crop of the whole clip, and the cuts stay as they are.
  if (verticalIn(clipIn(next, id).finish)) return next
  parts.forEach(({ id: partId }, i) => {
    const was = fits[i]
    const fit = to === 'blur' ? 'blur' : to === 'vertical' && was ? was
      : sideOf(was) ?? (to === 'vertical' && usual === 'blur' ? 'blur' : sides.get(partId) ?? 'center')
    const vertical = verticalIn(clipIn(next, id).parts[i]!.effects)
    if (vertical) next = changeEffect(next, { clipId: id, partId }, vertical.id, { fit })
  })
  return next
}

/** Remembers the sides that a change took away, and says which, or nothing. */
export function lostSides(before: Clip, after: Clip): string {
  const now = fitsIn(after)
  const lost: { number: number; side: Position }[] = []
  fitsIn(before).forEach((fit, i) => {
    const side = sideOf(fit)
    if (!side || sideOf(now[i])) return
    sides.set(before.parts[i]!.id, side)
    if (side !== 'center') lost.push({ number: i + 1, side })
  })
  const [first] = lost
  if (!first) return ''
  return lost.length === 1
    ? ` Cut ${first.number} no longer keeps the ${first.side.replace('-', ' ')} side.`
    : ` ${count(lost.length, 'cut')} no longer keep their own side.`
}
