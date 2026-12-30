/** Choosing the part of the picture that a crop keeps. */
import { batch, computed, signal } from '@preact/signals'
import { changeEffect, cropAll, type Place } from '../model/edit.ts'
import {
  type Box, cropBox, cropsDiffer, drawnBox, type Grip, hasShape, isWhole, movedBox, ratioOf, resizedBox, shapedBox,
  type ShapeName, type Shares, sharesOf, type Size, sizeBefore, typedShares, WHOLE_PICTURE,
} from '../model/picture.ts'
import type { Clip, Effect, EffectType, Id, Project } from '../model/project.ts'
import { view } from './finished.ts'
import { chosenPlace, effectsIn, focusRow, openEffect, tab, troubleIn } from './panel.ts'
import { change, clip, dragChange, edit, note, project, readOnly, sayChanged } from './studio.ts'

export type Crop = Extract<Effect, { type: 'crop' }>
type Chosen = { place: Place; crop: Crop; size: Size }

/** These change where things are in the picture, so the recording doesn't show what is cropped. */
const MOVES = new Set<EffectType>(['crop', 'zoom', 'vertical', 'shake'])

function onRecording({ parts }: Clip, effects: readonly Effect[], { partId }: Place, id: Id): boolean {
  const before = effects.slice(0, effects.findIndex((one) => one.id === id))
  return ![...before, ...(partId ? [] : parts.flatMap((part) => part.effects))].some(({ type }) => MOVES.has(type))
}

/** The crop whose settings are open. Its frame is on the picture. */
export const framed = computed<Chosen | null>(() => {
  if (!project.value || !clip.value || readOnly.value || tab.value !== 'effects') return null
  const place = chosenPlace()
  const crop = effectsIn(clip.value, place).find((one) => one.id === openEffect.value)
  if (crop?.type !== 'crop') return null
  const size = sizeBefore(project.value, place, crop.id)
  return size && { place, crop, size }
})
export const framedId = computed(() => framed.value?.crop.id)
/** Whether the recording itself is the picture that it crops. */
export const inRecording = computed(() => framed.value !== null
  && onRecording(clip.value!, effectsIn(clip.value!, framed.value.place), framed.value.place, framed.value.crop.id))

// Shapes. They last until the page closes, because a project only has the part itself.

/** `to` is what choosing the shape made of `from`, so that trying others doesn't shrink it each time. */
type Kept = { shape: ShapeName; from: Box; to: Box }
const shapes = signal<ReadonlyMap<Id, Kept>>(new Map())
const same = (one: Box, other: Box) =>
  one.x === other.x && one.y === other.y && one.width === other.width && one.height === other.height

/** The shape that stays while the frame changes. Undo may lead to a part that doesn't have it. */
export function shapeNow({ crop, size }: Chosen): ShapeName {
  const shape = shapes.value.get(crop.id)?.shape ?? 'free'
  const ratio = ratioOf(shape, size)
  return ratio === null || hasShape(cropBox(crop, size), ratio) ? shape : 'free'
}
const ratioNow = (chosen: Chosen) => ratioOf(shapeNow(chosen), chosen.size)

// Changing

const put = (place: Place, id: Id, shares: Shares) => (from: Project) => changeEffect(from, place, id, shares)
const sizeText = ({ width, height }: Size) => `${width}×${height}`

/** What a crop gives, and what that does to the other cuts and to texts. */
function sayPart(what: string, before: Project, { partId }: Place): void {
  const [now, was] = [clip.value!, before.clips.find(({ id }) => id === clip.value!.id)]
  const lost = [...now.parts.map(({ id }) => id), undefined].some((id) =>
    was && troubleIn(project.value!, now, id) === 'text' && troubleIn(before, was, id) !== 'text')
  sayChanged(`${what}${lost ? ' A text no longer fits.' : ''}${
    cropsDiffer(now, project.value!.media) ? ' Cuts of another shape get black bars.' : ''}`, before, partId)
  if (view.value === 'recording') note.value = { ...note.value!, see: 'clip' }
}
const sayCropped = (before: Project, { place, crop, size }: Chosen) => {
  const now = effectsIn(clip.value!, place).find((one) => one.id === crop.id)
  if (now?.type === 'crop') sayPart(`Cropped to ${sizeText(cropBox(now, size))}.`, before, place)
}

/** What the mouse does to the frame: a side or corner, all of it, or a new one from this point. */
export type Hold = Grip | 'all' | { x: number; y: number }

/** Follows the mouse. `move` gets how far it went, in pixels of the video. */
export function dragCrop(chosen: Chosen, hold: Hold) {
  const { place, crop, size } = chosen
  const [box, ratio] = [cropBox(crop, size), ratioNow(chosen)]
  const drag = dragChange((before) => {
    // Delete is then about the crop.
    focusRow.value = crop.id
    sayCropped(before, chosen)
  })
  return { ...drag, move(x: number, y: number) {
    const next = hold === 'all' ? movedBox(box, x, y, size)
      : 'across' in hold ? resizedBox(box, hold, x, y, size, ratio) : drawnBox(hold, x, y, size, ratio)
    drag.move(put(place, crop.id, sharesOf(next, size)))
  } }
}

/** Arrow keys: a hundredth of the picture, or a tenth. Quick ones are one step to undo. */
export function nudge(chosen: Chosen, hold: Grip | 'all', across: number, down: number, far: boolean): void {
  const { place, crop, size } = chosen
  const by = (side: number) => Math.max(2, side / (far ? 10 : 100))
  const [box, x, y] = [cropBox(crop, size), across * by(size.width), down * by(size.height)]
  const ratio = ratioNow(chosen)
  // One direction decides alone. The other one would hold a locked shape back.
  const grip = hold !== 'all' && ratio !== null ? { across: x ? hold.across : 0, down: y ? hold.down : 0 } as Grip : hold
  const next = grip === 'all' ? movedBox(box, x, y, size) : resizedBox(box, grip, x, y, size, ratio)
  change(put(place, crop.id, sharesOf(next, size)), `${crop.id}.part`)
}

export function setShape(chosen: Chosen, shape: ShapeName): void {
  const { place, crop, size } = chosen
  const [box, ratio, kept] = [cropBox(crop, size), ratioOf(shape, size), shapes.value.get(crop.id)]
  const from = kept && same(kept.to, box) ? kept.from : box
  const to = ratio === null ? box : shapedBox(from, ratio, size)
  const before = project.value!
  batch(() => {
    if (!same(to, box) && !edit(put(place, crop.id, sharesOf(to, size)))) return
    shapes.value = new Map(shapes.value).set(crop.id, { shape, from: ratio === null ? box : from, to })
    if (!same(to, box)) sayCropped(before, chosen)
  })
}

/** Gives the reason if the number can't be used, or null. */
export function typePart(chosen: Chosen, key: keyof Shares, value: number): string | null {
  const { place, crop, size } = chosen
  const before = project.value!
  const { left, top, width, height } = crop
  const problem = change(put(place, crop.id,
    typedShares({ left, top, width, height }, key, value, size, ratioNow(chosen))))
  if (!problem) sayCropped(before, chosen)
  return problem
}

export function keepWhole({ place, crop }: Chosen): void {
  const before = project.value!
  if (isWhole(crop) || !edit(put(place, crop.id, WHOLE_PICTURE))) return
  shapes.value = new Map([...shapes.value].filter(([id]) => id !== crop.id))
  sayPart('The whole picture is kept.', before, place)
}

/** Closes the settings, which shows the finished clip cropped. */
export function done({ crop }: Chosen): void {
  batch(() => {
    openEffect.value = null
    focusRow.value = crop.id
  })
}

/** The crop of the chosen cut, or else the first there is. */
export function cropToCopy(): Crop | undefined {
  const { parts } = clip.value!
  const { partId } = chosenPlace()
  return [...parts.filter(({ id }) => id === partId), ...parts].flatMap((part) => part.effects)
    .find((one) => one.type === 'crop')
}

export function cropOthers(crop: Crop): void {
  const before = project.value!
  if (edit((from) => cropAll(from, clip.value!.id, crop))) sayPart('Every cut now has the same crop.', before, {
    clipId: clip.value!.id })
}

