/** What a person can do with effects. The panel only shows this and calls it. */
import { batch, signal } from '@preact/signals'
import {
  addEffect, addMedia, changeEffect, type EffectChanges, effectContext, EditError, mediaNamed,
  moveEffect, type Place, removeEffect, sortEffects, updateMedia, verticalAgain,
} from '../model/edit.ts'
import {
  type Clip, type Effect, type EffectType, fileIn, type Id, type Media, newEffect, newId, type Position, type Project,
  type Range,
} from '../model/project.ts'
import { cropsOfVertical, isCropping } from '../model/picture.ts'
import { bestPlace, stepOf, type Warning } from '../model/steps.ts'
import { floorToMillisecond, formatTime, watchedAt } from '../model/time.ts'
import { effectTrouble, generateScript, ScriptProblem } from '../script/generate.ts'
import type { Extra } from '../media/facts.ts'
import { filesOf, saveFile } from '../store/db.ts'
import { choose, type Chosen, mediaKind } from './files.ts'
import * as finished from './finished.ts'
import { loadedFonts } from './fonts.ts'
import { broken, missing, noteFile, unstored } from './kept.ts'
import { textNews } from './news.ts'
import * as player from './player.ts'
import { lostSides, shaped, type Shaping } from './shape.ts'
import {
  behind, change, clip, clipId, dragChange, edit, explain, finishedTime, here, leaveCut, lookOnly, note, openChosen, pick, project, quiet, say,
  sayChanged, screen, selected, selectedIndex, WHOLE,
} from './studio.ts'

/** What the right side shows. Notes is a mode of its own, and the others are Edit. */
export const tab = signal<'effects' | 'script' | 'notes'>('effects')
/** The effect whose settings are shown. */
export const openEffect = signal<Id | null>(null)
/** The text whose words get the keyboard as soon as they are on the page. */
export const typeInto = signal<Id | null>(null)
/** The effect whose row gets the keyboard, after it was added with the mouse. */
export const focusRow = signal<Id | null>(null)

export function effectsIn(from: Clip, { partId }: Place): Effect[] {
  return (partId ? from.parts.find((one) => one.id === partId)?.effects : from.finish) ?? []
}

/** What is chosen on the left. */
export function chosenPlace(): Place {
  const part = clip.value!.parts[selectedIndex.value]
  return { clipId: clip.value!.id, ...(part && { partId: part.id }) }
}

// Adding

/** With less than this left, as watched, an effect goes to the start instead. */
const ROOM = 0.5

/** Where on a place's own clock something new starts. */
function momentIn(place: Place): { at: number; moved: boolean } {
  const { span, pace } = effectContext(project.value!, place)
  const { index, at } = here()
  // In the finished clip, only the cut on screen counts, also if others show the same moment.
  const elsewhere = finished.view.value === 'clip' && clip.value!.parts[index]?.id !== place.partId
  const now = place.partId ? elsewhere ? -1 : at : index < 0 ? -1 : finishedTime(index, at)
  const left = pace ? watchedAt(pace, span.end) - watchedAt(pace, now) : 0
  if (now >= span.start && now < span.end && left >= ROOM) return { at: now, moved: false }
  return { at: span.start, moved: now !== span.start }
}

/** These change nothing that can be seen. */
const SOUND = new Set<EffectType>(['denoise', 'volume', 'mute', 'music'])

/**
 * These last from this moment to the end of a cut. On the whole clip, the first of its kind is
 * for all of it.
 */
const LASTING = new Set<EffectType>(['zoom', 'slow', 'black-and-white', 'vhs', 'mute', 'volume'])
const timesOf = (effect: Effect) => 'range' in effect ? effect.range : undefined

/** `fromNow`: text starts at this moment. Otherwise it lasts as long as the clip. */
export function add(type: EffectType, place = chosenPlace(), file?: Media,
  fromNow = place.partId !== undefined): void {
  if (lookOnly()) return
  leaveCut()
  const { name, once } = stepOf(type)
  const effects = effectsIn(clip.value!, place)
  const kin = effects.filter((one) => one.type === type)
  const timed = type === 'shake' || type === 'text' && fromNow
    || LASTING.has(type) && (place.partId !== undefined || kin.some(timesOf))
  const { at, moved } = momentIn(place)
  // Several of these can follow each other.
  const there = once && kin.find((one) => {
    const range = timesOf(one)
    return !range || at >= range.start && at < range.end
  })
  if (there) {
    batch(() => {
      selected.value = place.partId ?? WHOLE
      openEffect.value = there.id
    })
    return say(`${name} is here already.`)
  }
  const before = project.value!
  let id = ''
  batch(() => {
    const done = edit((from) => {
      const next = file ? addMedia(from, file) : from
      const context = effectContext(next, place,
        { ...(timed && { at }), ...(file && { mediaId: mediaNamed(next, file.name)!.id }) })
      const effect = newEffect(type, context)
      id = effect.id
      return addEffect(next, place, effect, bestPlace(effects, type))
    })
    if (!done) return
    selected.value = place.partId ?? WHOLE
    openEffect.value = id
    tab.value = 'effects'
    if (type === 'text') typeInto.value = id
    const where = place.partId ? 'cut' : 'clip'
    const added = effectsIn(clip.value!, place).find((one) => one.id === id)
    const range = added && timesOf(added)
    sayChanged(LASTING.has(type) ? range
      ? `${name} added from ${formatTime(range.start)} to ${formatTime(range.end)}.`
      : `${name} added to the whole ${where}.`
      : timed && moved ? `${name} added at the start of the ${where}.`
        : type === 'crop' ? 'Crop added. Drag over the part to keep.' : `${name} added.`,
      before, place.partId)
    // The frame of a crop is on the picture already.
    if (finished.view.value === 'recording' && !SOUND.has(type) && type !== 'crop') note.value = { ...note.value!, see: 'clip' }
  })
}

/** T: to the cut at this moment, or to the whole clip if that is chosen. */
export function addText(): void {
  if (lookOnly()) return
  const { parts } = clip.value!
  if (!parts.length) return say('Mark a cut first, then add text to it.', { bad: true })
  if (behind()) return
  player.pause()
  finished.pause()
  batch(() => {
    if (selected.value !== WHOLE) {
      const part = parts[here().index] ?? parts[selectedIndex.value] ?? parts[0]!
      selected.value = part.id
    }
    add('text', chosenPlace(), undefined, true)
  })
}

// Files

/** A copy that was kept before, such as of a song that was removed and is added again. */
async function keptBefore(projectId: Id, file: File): Promise<Id | undefined> {
  const all = await filesOf(projectId).catch(() => [])
  return all.find(({ file: one }) => one instanceof File && one.name === file.name
    && one.size === file.size && one.lastModified === file.lastModified)?.mediaId
}

/** Adds to the message if a file is only here until the page closes. */
function sayUnstored({ id, name }: Media): void {
  if (!unstored.value.has(id)) return
  const said = note.value
  say(`${said ? `${said.text} ` : ''}This browser couldn't keep ${name}, so it goes when this page closes.`,
    said?.undo ? { undo: true } : {})
}

/** Keeps a copy in this browser, so that it is there next time. Throws if it can't be used. */
async function keep(file: File, kind: Extra): Promise<Media> {
  const id = project.value!.id
  const { factsOf } = await import('../media/facts.ts')
  const media: Media = {
    id: newId(), kind, name: file.name, size: file.size, lastModified: file.lastModified,
    ...await factsOf(file, kind),
  }
  const before = await keptBefore(id, file)
  if (before) media.id = before
  const now = project.value
  if (now?.id !== id) throw new EditError('That project is no longer open.')
  // The same file may be there already. A different one with its name is refused here.
  const known = mediaNamed(addMedia(now, media), media.name)!
  if (known.kind !== kind) throw new EditError(`${file.name} is already used for something else.`)
  if (known.id !== before) {
    // Without storage, it can still be used for now.
    await saveFile({ mediaId: known.id, projectId: id, file })
      .then(() => noteFile(known.id), () => noteFile(known.id, file))
  }
  if (project.value?.id !== id) throw new EditError('That project is no longer open.')
  return known
}

/** For music and logos: asks for the file first. */
export async function addWithFile(type: 'music' | 'logo', place = chosenPlace()): Promise<void> {
  if (lookOnly()) return
  const kind = type === 'music' ? 'music' : 'image'
  try {
    const chosen = await choose(kind)
    if (!chosen) return
    const media = await keep(chosen.file, kind)
    add(type, place, media)
    sayUnstored(media)
  } catch (error) { say(explain(error), { bad: true }) }
}

/** Gives the reason if the file can't be used, or null. */
export async function changeFile(place: Place, id: Id, kind: 'music' | 'image'): Promise<string | null> {
  try {
    const chosen = await choose(kind)
    if (!chosen) return null
    const media = await keep(chosen.file, kind)
    const problem = change((from) => {
      const next = addMedia(from, media)
      return changeEffect(next, place, id, { mediaId: mediaNamed(next, media.name)!.id })
    })
    quiet()
    if (!problem) sayUnstored(media)
    return problem
  } catch (error) { return explain(error) }
}

/** Asks for a font file and gives it to a text. Returns the reason if it can't be used, or null. */
export async function uploadFont(place: Place, id: Id): Promise<string | null> {
  if (lookOnly()) return null
  try {
    const chosen = await choose('font')
    return chosen && await giveFont(place, id, chosen.file)
  } catch (error) { return explain(error) }
}

async function giveFont(place: Place, id: Id, file: File): Promise<string | null> {
  const there = mediaNamed(project.value!, file.name)
  if (there?.kind === 'font' && (missing.value.has(there.id) || broken.value.has(there.id))) {
    const problem = await restore(there, file)
    return problem ?? change((from) => changeEffect(from, place, id, { font: mediaNamed(from, file.name)!.id }))
  }
  const isFirst = !project.value!.media.some((one) => one.kind === 'font')
  const media = await keep(file, 'font')
  const problem = change((from) => {
    const next = addMedia(from, media)
    return changeEffect(next, place, id, { font: mediaNamed(next, media.name)!.id })
  })
  quiet()
  if (problem) return problem
  if (isFirst) say('The zip will include this font. Check that its licence lets you share it.')
  sayUnstored(media)
  return null
}

/** The project with one file in the place of another, wherever that is used. */
function swapped(from: Project, gone: Media, media: Media): Project {
  const there = mediaNamed(from, media.name)
  // It may be in the project already, for another effect.
  const known = there && there.id !== gone.id && addMedia(from, media) === from ? there : null
  const { id: newOne, ...facts } = media
  const next = known ? from : updateMedia(from, gone.id, facts)
  const id = known?.id ?? newOne
  if (id === gone.id) return next
  const point = (effects: Effect[]) => effects.map((one) =>
    fileIn(one) !== gone.id ? one : one.type === 'text' ? { ...one, font: id } : { ...one, mediaId: id } as Effect)
  return {
    ...next, updatedAt: new Date().toISOString(),
    media: known ? next.media : next.media.map((one) => one.id === gone.id ? { ...one, id } : one),
    clips: next.clips.map((one) => ({ ...one, finish: point(one.finish),
      parts: one.parts.map((part) => ({ ...part, effects: point(part.effects) })) })),
  }
}

/**
 * A missing file, or another in its place. Every effect that uses it has it again. Another file
 * gets an id of its own, so that undo leads back to the missing one.
 */
export async function bringBack(gone: Media): Promise<string | null> {
  try {
    const projectId = project.value!.id
    const chosen = await choose(gone.kind === 'recording' ? 'music' : gone.kind)
    return chosen && project.value?.id === projectId ? await restore(gone, chosen.file) : null
  } catch (error) { return explain(error) }
}

async function restore(gone: Media, file: File): Promise<string | null> {
  const kind = gone.kind === 'recording' ? 'music' : gone.kind
  try {
    const projectId = project.value!.id
    const same = file.name === gone.name && file.size === gone.size
    const { factsOf } = await import('../media/facts.ts')
    const media: Media = {
      id: same ? gone.id : await keptBefore(projectId, file) ?? newId(), kind, name: file.name,
      size: file.size, lastModified: file.lastModified, ...await factsOf(file, kind),
    }
    if (project.value?.id !== projectId) return null
    const problem = change((from) => swapped(from, gone, media))
    if (problem) return problem
    const swap = project.value
    const { id } = mediaNamed(project.value, media.name)!
    await saveFile({ mediaId: id, projectId, file }).then(() => noteFile(id), () => noteFile(id, file))
    say(file.name === gone.name ? `${file.name} is here again.` : `${file.name} takes the place of ${gone.name}.`,
      { undo: !same && project.value === swap })
    sayUnstored({ ...media, id })
    return null
  } catch (error) { return explain(error) }
}

/** A file from the plain input or dropped on the page. Music and pictures go to the whole clip. */
export async function takeFile(chosen: Chosen | null): Promise<void> {
  const kind = chosen && screen.value.kind === 'editor' ? mediaKind(chosen.file) : null
  if (!chosen || !kind) return openChosen(chosen)
  if (lookOnly()) return
  if (kind === 'font') {
    const place = chosenPlace()
    const text = effectsIn(clip.value!, place).find((one) => one.id === openEffect.value && one.type === 'text')
    if (!text) return say('Open a text first, then drop the font on it.', { bad: true })
    const problem = await giveFont(place, text.id, chosen.file).catch(explain)
    return problem ? say(problem, { bad: true }) : undefined
  }
  const type = kind === 'music' ? 'music' : 'logo'
  if (!clip.value!.parts.length)
    return say(`Mark a cut first, then add ${type === 'music' ? 'music' : 'a logo'}.`, { bad: true })
  const place = { clipId: clip.value!.id }
  try {
    const media = await keep(chosen.file, kind)
    if (clip.value?.id !== place.clipId) return
    batch(() => {
      selected.value = WHOLE
      add(type, place, media)
      sayUnstored(media)
    })
  } catch (error) { say(explain(error), { bad: true }) }
}

// Changing

/** Gives the reason if the value can't be used, or null. Quick changes are one step to undo. */
export function set(place: Place, id: Id, key: string, value: unknown): string | null {
  const before = project.value!
  const problem = change((from) => {
    const next = changeEffect(from, place, id, { [key]: value } as EffectChanges)
    // Words are always kept, and marked if a script can't hold them. A size can be refused.
    const trouble = key === 'size' && !effectTrouble(from, place, id) && effectTrouble(next, place, id)
    if (trouble) throw new EditError(trouble)
    return next
    // Moving a text to another place is a step of its own, however quick.
  }, key === 'position' ? undefined : `${id}.${key}`)
  const news = problem || key !== 'factor' ? ''
    : textNews(before, project.value!, place.clipId, place.partId)
  if (news) say(`Speed changed.${news}`, { undo: true })
  return problem
}

/** A part of the time, from this moment on, instead of all of it. All but text then last to the end. */
export function giveTimes(place: Place, id: Id): string | null {
  const { at } = momentIn(place)
  const context = effectContext(project.value!, place, { at })
  const { start, end } = context.span
  const { type } = effectsIn(clip.value!, place).find((one) => one.id === id)!
  if (at > start && LASTING.has(type))
    return set(place, id, 'range', { start: floorToMillisecond(at), end: floorToMillisecond(end) })
  const text = newEffect('text', context)
  return set(place, id, 'range', text.type === 'text' ? text.range : undefined)
}

/** A start after the old end takes the whole time along, or as much as there is room for. */
export function moveEdge(place: Place, id: Id, range: Range, edge: 'start' | 'end',
  to: number): string | null {
  const next = { ...range, [edge]: to }
  const last = effectContext(project.value!, place).span.end
  if (edge === 'start' && to >= range.end && to < last)
    next.end = Math.min(last, to + range.end - range.start)
  return set(place, id, 'range', next)
}

/** Follows the mouse with the times of an effect. `move` gets them unlimited. */
export function dragTimes(place: Place, id: Id) {
  const { span } = effectContext(project.value!, place)
  const drag = dragChange((before) => {
    const one = effectsIn(clip.value!, place).find((other) => other.id === id)
    if (!one || !('range' in one) || !one.range) return
    sayChanged(`${stepOf(one.type).name} now from ${formatTime(one.range.start)} to ${
      formatTime(one.range.end)}.`, before, place.partId)
  })
  return {
    move: ({ start, end }: Range) => drag.move((from) => changeEffect(from, place, id,
      { range: { start: Math.max(start, span.start), end: Math.min(end, span.end) } })),
    end: drag.end,
  }
}

/** Follows the mouse with the side that a zoom goes to. */
export function dragSide(place: Place, id: Id) {
  const drag = dragChange((before) => {
    const one = effectsIn(clip.value!, place).find((other) => other.id === id)
    if (one?.type === 'zoom') sayChanged(`Zoom goes to the ${one.position.replace('-', ' ')}.`, before, place.partId)
  })
  return { ...drag, move: (position: Position) =>
    drag.move((from) => changeEffect(from, place, id, { position })) }
}

export function move(place: Place, id: Id, to: number): void {
  const { length } = effectsIn(clip.value!, place)
  if (to < 0 || to >= length) return
  leaveCut()
  if (edit((from) => moveEffect(from, place, id, to)))
    say(`Now effect ${to + 1} of ${length}.`, { undo: true })
}

export function remove(place: Place, effect: Effect): void {
  const before = project.value!
  if (edit((from) => removeEffect(from, place, effect.id)))
    sayChanged(`${stepOf(effect.type).name} removed.`, before, place.partId)
}

const SHAPED: Record<Shaping, string> = {
  original: 'Every cut has its own shape again.', vertical: 'Every cut is now vertical.',
  center: 'Every cut now fills the screen.', blur: 'Every cut now shows the whole picture.',
}

/** What a change of the shape did to crops, or nothing. */
function croppedNow(to: Shaping, before: Clip, after: Clip): string {
  if (before.finish.some(isCropping) && !after.finish.some(isCropping)) return ' Each now has the crop too.'
  const { parts, finish } = before
  const wasVertical = parts.some(({ effects }) => effects.some(({ type }) => type === 'vertical'))
  return to === 'original' && (cropsOfVertical(finish, wasVertical) || parts.some(({ effects }) => cropsOfVertical(effects)))
    ? ' The crop may now keep another part, so look at it.' : ''
}

export function reshape(to: Shaping): void {
  const [from, before] = [project.value!, clip.value!]
  if (!edit((now) => shaped(now, before.id, to))) return
  const lost = clip.value!.parts.findIndex(({ id }) =>
    troubleIn(project.value!, clip.value!, id) === 'text' && !troubleIn(from, before, id))
  say(SHAPED[to] + croppedNow(to, before, clip.value!) + lostSides(before, clip.value!)
    + (lost < 0 ? '' : ` A text in cut ${lost + 1} no longer fits.`), { undo: true })
}

export function fix(place: Place, effect: Effect, how: Warning['fix']): void {
  if (how === 'shape' && effect.type === 'vertical') {
    if (edit((from) => shaped(from, place.clipId, 'vertical')))
      say('Vertical is now in every cut, before its text.', { undo: true })
  } else if (how === 'vertical') {
    if (edit((from) => verticalAgain(from, place))) say('Vertical again, after the crop.', { undo: true })
  } else if (edit((from) => sortEffects(from, place))) say('Order fixed.', { undo: true })
}


export function copy(what: 'Script' | 'Prompt', text: string): void {
  navigator.clipboard.writeText(text).then(() => say(`${what} copied.`),
    () => say("The browser didn't allow copying. Select the text and press Ctrl+C.", { bad: true }))
}

// Problems

/** What would stop the script in a cut, or on the whole clip, or null. */
export function troubleIn(from: Project, of: Clip, partId?: Id): 'text' | 'crop' | null {
  void loadedFonts.value
  const place = { clipId: of.id, ...(partId && { partId }) }
  const found = effectsIn(of, place).find((one) => effectTrouble(from, place, one.id) !== null)
  return found ? found.type === 'crop' ? 'crop' : 'text' : null
}

/** The script of a clip, or why there is none. */
export function scriptOf(from: Project, id: Id): string | ScriptProblem {
  void loadedFonts.value
  try {
    return generateScript(from, id)
  } catch (error) {
    if (error instanceof ScriptProblem) return error
    throw error
  }
}

/** Where these files are used, from the first clip to the last. */
export function spotsOf(clips: readonly Clip[], files: readonly Media[]) {
  const uses = (one: Effect) => files.some(({ id }) => id === fileIn(one))
  return clips.flatMap(({ id, parts, finish }) => [
    ...parts.flatMap((part) => part.effects.filter(uses)
      .map((one) => ({ id, at: { partId: part.id, effectId: one.id } }))),
    ...finish.filter(uses).map((one) => ({ id, at: { effectId: one.id } }))])
}

/** Opens an effect of this clip, and what it belongs to, without moving the playhead. */
export function openIn(id: Id): Place | null {
  const { parts, finish } = clip.value!
  const part = parts.find((one) => one.effects.some((effect) => effect.id === id))
  if (!part && !finish.some((one) => one.id === id)) return null
  leaveCut()
  batch(() => {
    selected.value = part?.id ?? WHOLE
    tab.value = 'effects'
    openEffect.value = id
  })
  return chosenPlace()
}

/** Opens what a problem is about. */
export function showSpot(id: Id, at: NonNullable<ScriptProblem['at']>): void {
  batch(() => {
    clipId.value = id
    if (at.partId) pick(at.partId)
    else selected.value = WHOLE
    tab.value = 'effects'
    if (!at.effectId) return
    leaveCut()
    const type = effectsIn(clip.value!, chosenPlace()).find((one) => one.id === at.effectId)?.type
    openEffect.value = at.effectId
    if (type === 'text') typeInto.value = at.effectId
  })
}
