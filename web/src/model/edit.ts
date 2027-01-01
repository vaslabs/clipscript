/**
 * Every change a person can make. Each gives a new project and leaves the old one alone, or
 * throws an EditError with a message to show. A change that does nothing gives the same project.
 *
 * Effects are placed by their times. When cuts change, those times are made to fit again; see
 * `fitRange`. While someone drags a cut's edge, apply each step to the project from before the
 * drag, so that moving back brings the old times back too.
 */
import {
  type Clip, EditError, type Effect, type EffectContext, effectProblem, type EffectType,
  fileIn, finishSpan, fitEffects, type Id, lengthened, MAX_EFFECTS, MAX_PARTS, type Media, mediaProblem, newId,
  type Part, partProblem, type Project, type Range, sameNameKey, TOO_MANY_PARTS, usedFiles,
} from './project.ts'
import type { Font } from './fonts.ts'
import { cropsDiffer, cropShares, cropsOfVertical, cutsCanTake, isCropping, shapeAfter } from './picture.ts'
import { bestPlace, inBestOrder } from './steps.ts'
import {
  clockOf, cutLength, floorToMillisecond, joinedLengthOf, lengthsThrough, pacesThrough, slowedPace,
} from './time.ts'

export { EditError }

/** Where an effect is: in a cut, or in the clip's finish. */
export type Place = { clipId: Id; partId?: Id }

/** Players and files disagree a little on where a recording ends. */
const END_TOLERANCE = 0.05

type HasId = { id: Id }

function need<T extends HasId>(list: readonly T[], id: Id, what: string): T {
  const found = list.find((one) => one.id === id)
  if (!found) throw new EditError(`This ${what} is no longer there.`)
  return found
}

function replaced<T extends HasId>(list: readonly T[], item: T): T[] {
  return list.map((one) => one.id === item.id ? item : one)
}

function without<T extends HasId>(list: readonly T[], id: Id, what: string): T[] {
  need(list, id, what)
  return list.filter((one) => one.id !== id)
}

function inserted<T>(list: readonly T[], item: T, at = list.length): T[] {
  return list.toSpliced(Math.max(0, at), 0, item)
}

/** The same list if there is nowhere to move to. */
function moved<T extends HasId>(list: T[], id: Id, to: number, what: string): T[] {
  const item = need(list, id, what)
  if (to < 0 || to >= list.length || list[to] === item) return list
  return without(list, id, what).toSpliced(to, 0, item)
}

function checked(problem: string | null): void {
  if (problem) throw new EditError(problem)
}

function updated(project: Project, changes: Partial<Project>): Project {
  return { ...project, ...changes, updatedAt: new Date().toISOString() }
}

function withClip(project: Project, clip: Clip): Project {
  return updated(project, { clips: replaced(project.clips, settled(clip, project.media)) })
}

// Keeping times inside

function settled(clip: Clip, media: readonly Media[]): Clip {
  const parts = clip.parts.map((part) =>
    ({ ...part, effects: fitEffects(part.effects, part, cutLength(part, media)) }))
  const next = { ...clip, parts }
  return { ...next, finish: fitEffects(clip.finish, finishSpan(next, media), joinedLengthOf(next, media)) }
}

// Cuts

function tidyPart(part: Part, media: readonly Media[]): Part {
  const tidy = clamped(part, media)
  checked(partProblem(tidy, media))
  return tidy
}

function clamped(part: Part, media: readonly Media[]): Part {
  const length = media.find((one) => one.id === part.mediaId)?.duration
  const past = length !== undefined && part.end > length && part.end <= length + END_TOLERANCE
  return {
    ...part, start: floorToMillisecond(part.start),
    end: floorToMillisecond(past ? length : part.end),
  }
}

/** A cut that was fine, after its recording changed. */
function refitted(part: Part, media: readonly Media[]): Part {
  const tidy = clamped(part, media)
  // All of it may be in the moment that is gone.
  if (tidy.start >= tidy.end) tidy.start = Math.max(0, floorToMillisecond(tidy.end - 0.001))
  const refit = lengthened(tidy, media)
  checked(partProblem(refit, media))
  return refit
}

/**
 * Adds a cut from `newPart`, at the end or before the one at `at`. It gets the shape of the
 * clip's last cut and the crop that all cuts have, unless it has its own.
 */
export function addPart(project: Project, clipId: Id, part: Part, at?: number): Project {
  const clip = need(project.clips, clipId, 'clip')
  if (clip.parts.length >= MAX_PARTS)
    throw new EditError(TOO_MANY_PARTS)
  const last = clip.parts.at(-1)?.effects.find(isVertical)
  const crops = sharedCrops(clip)
  const cropped = part.effects.some(isCrop) || !cutsCanTake({ ...clip, parts: [part] }, crops, project.media)
    ? part.effects : part.effects.toSpliced(bestPlace(part.effects, 'crop'), 0, ...copied(crops))
  const shaped = { ...part, effects: last && !part.effects.some(isVertical) ? withShape(cropped, last.fit) : cropped }
  const tidy = tidyPart(shaped, project.media)
  return withClip(project, { ...clip, parts: inserted(clip.parts, tidy, at) })
}

export function removePart(project: Project, clipId: Id, partId: Id): Project {
  const clip = need(project.clips, clipId, 'clip')
  return withClip(project, { ...clip, parts: without(clip.parts, partId, 'cut') })
}

/** Moves a cut to a place in the list, counted from 0. */
export function movePart(project: Project, clipId: Id, partId: Id, to: number): Project {
  const clip = need(project.clips, clipId, 'clip')
  const parts = moved(clip.parts, partId, to, 'cut')
  return parts === clip.parts ? project : withClip(project, { ...clip, parts })
}

export function retimePart(project: Project, clipId: Id, partId: Id,
  times: { start?: number; end?: number }): Project {
  const clip = need(project.clips, clipId, 'clip')
  const old = need(clip.parts, partId, 'cut')
  const part = tidyPart(
    { ...old, start: times.start ?? old.start, end: times.end ?? old.end }, project.media)
  if (part.start === old.start && part.end === old.end) return project
  return withClip(project, { ...clip, parts: replaced(clip.parts, part) })
}

/** What should happen in a cut, in words. Empty words remove the note. */
export function setNote(project: Project, clipId: Id, partId: Id, note: string): Project {
  const clip = need(project.clips, clipId, 'clip')
  const { note: old = '', ...part } = need(clip.parts, partId, 'cut')
  if (note === old) return project
  const noted = note ? { ...part, note } : part
  return withClip(project, { ...clip, parts: replaced(clip.parts, noted) })
}

// Shape

type Vertical = Extract<Effect, { type: 'vertical' }>
/** Steps that a later `vertical` would shrink or crop, or that belong at the end. */
const AFTER_VERTICAL: readonly EffectType[] = [
  'black-and-white', 'shake', 'vhs', 'logo', 'text', 'music', 'fade-out']

function isVertical(effect: Effect): effect is Vertical {
  return effect.type === 'vertical'
}

/**
 * The effects with exactly one `vertical`, or none if `fit` is null. A crop of a vertical picture
 * stays as it is, with what comes before it, and is made vertical again.
 */
function withShape(effects: Effect[], fit: Vertical['fit'] | null): Effect[] {
  const kept = fit === null ? 0 : cropsOfVertical(effects)
  if (kept) return shapedFrom(effects, kept, fit)
  const old = effects.find(isVertical)
  const rest: Effect[] = effects.filter((one) => !isVertical(one))
  if (fit === null) return old ? rest : effects
  const vertical: Vertical = { id: old?.id ?? newId(), type: 'vertical', fit }
  const text = effects.findIndex((one) => one.type === 'text')
  if (old && (text < 0 || effects.indexOf(old) < text)) {
    if (old.fit === fit && rest.length === effects.length - 1) return effects
    return effects.filter((one) => one === old || !isVertical(one))
      .map((one) => one === old ? vertical : one)
  }
  return inserted(rest, vertical, Math.max(placeForVertical(rest), rest.findLastIndex(isCropping) + 1))
}

function shapedFrom(effects: Effect[], from: number, fit: Vertical['fit'] | null): Effect[] {
  const old = effects.slice(from)
  const next = withShape(old, fit)
  return next === old ? effects : [...effects.slice(0, from), ...next]
}

function placeForVertical(effects: readonly Effect[]): number {
  const before = effects.findIndex((one) => AFTER_VERTICAL.includes(one.type))
  return before < 0 ? effects.length : before
}

// These change where things are, so a crop after them keeps something else than one before them.
const MOVES: readonly EffectType[] = ['zoom', 'vertical', 'shake']
/** And these would be cut by a crop after them. */
const CUT_BY_CROP: readonly EffectType[] = [...MOVES, 'vhs', 'logo', 'text']

/** The clip with its crops in every cut, or null if the cuts wouldn't keep the same part. */
function withCropsInCuts(clip: Clip, media: readonly Media[]): Clip | null {
  const crops = clip.finish.filter(isCropping)
  const before = clip.finish.slice(0, clip.finish.findLastIndex(isCropping))
  if (before.some(({ type }) => CUT_BY_CROP.includes(type)) || clip.parts.some((part) => part.effects.some(isVertical)
        || part.effects.length + crops.length >= MAX_EFFECTS)
      || !cutsCanTake(clip, crops, media)) return null
  const parts = clip.parts.map((part) => {
    const after = part.effects.findLastIndex((one) => one.type === 'zoom' || isCropping(one)) + 1
    return { ...part, effects: part.effects.toSpliced(Math.max(placeForVertical(part.effects), after), 0, ...copied(crops)) }
  })
  return { ...clip, parts, finish: clip.finish.filter((one) => !isCropping(one)) }
}

const copied = (crops: readonly Crop[]) => crops.map((one) => ({ ...one, id: newId() }))

/** The crops that all cuts have, or none if one keeps another part. */
function sharedCrops({ parts }: Clip): Crop[] {
  const lists = parts.map(({ effects }) => effects.slice(0, effects.findLastIndex(isCropping) + 1))
  if (lists.some((list) => list.some(({ type }) => MOVES.includes(type)))) return []
  const crops = lists.map((list) => list.filter(isCropping))
  const same = crops.every((all) => all.length === crops[0]!.length
    && all.every((one, i) => sameValues({ ...one, id: '' }, { ...crops[0]![i]!, id: '' })))
  return same ? crops[0] ?? [] : []
}

/**
 * Makes every cut vertical, or gives them all their own shape back with null. It belongs to
 * cuts because one for the whole clip would shrink the text inside them, so it replaces that.
 * Crops of the whole clip go into the cuts with it, as they would keep another part of a vertical
 * picture. If the cuts can't take them, vertical comes after them instead.
 * A clip without cuts stays as it is.
 */
export function setShape(project: Project, clipId: Id, fit: Vertical['fit'] | null): Project {
  const clip = need(project.clips, clipId, 'clip')
  if (!clip.parts.length) return project
  if (fit !== null && clip.finish.some(isCropping)) {
    const next = withCropsInCuts(clip, project.media)
    if (next) return setShape(withClip(project, next), clipId, fit)
    const finish = shapedFrom(clip.finish, clip.finish.findLastIndex(isCropping) + 1, fit)
    return finish === clip.finish ? project : withClip(project, { ...clip, finish })
  }
  const parts = clip.parts.map((part) => {
    const effects = withShape(part.effects, fit)
    return effects === part.effects ? part : { ...part, effects }
  })
  const finish = withShape(clip.finish, null)
  if (finish === clip.finish && parts.every((part, i) => part === clip.parts[i])) return project
  return withClip(project, { ...clip, parts, finish })
}

/** Makes the picture vertical again after the last crop of a place, as it was before that. */
export function verticalAgain(project: Project, place: Place): Project {
  const { effects, put } = effectsAt(project, place)
  const first = place.partId === undefined ? need(project.clips, place.clipId, 'clip').parts[0]?.effects ?? [] : []
  const at = effects.findLastIndex(isCropping) + 1
  const was = shapeAfter(effects.slice(0, at), shapeAfter(first))
  const next = was ? shapedFrom(effects, at, was.fit) : effects
  return next === effects ? project : put(next)
}

type Crop = Extract<Effect, { type: 'crop' }>
const isCrop = (effect: Effect): effect is Crop => effect.type === 'crop'

/** Gives every cut the same crop, which takes the place of its own. */
export function cropAll(project: Project, clipId: Id, { left, top, width, height }: Omit<Crop, 'id' | 'type'>): Project {
  const clip = need(project.clips, clipId, 'clip')
  const parts = clip.parts.map((part) => {
    const old = part.effects.filter(isCrop)
    const crop: Crop = { id: old[0]?.id ?? newId(), type: 'crop', left, top, width, height }
    if (old.length === 1 && sameValues(old[0]!, crop)) return part
    if (old.length === 1) return { ...part, effects: replaced<Effect>(part.effects, crop) }
    const rest = part.effects.filter((one) => !isCrop(one))
    return { ...part, effects: inserted<Effect>(rest, crop, bestPlace(rest, 'crop')) }
  })
  return parts.every((part, i) => part === clip.parts[i]) ? project : withClip(project, { ...clip, parts })
}

/** Every cut cropped as the chosen one is, or else the first that is, or null if that gives no equal shapes. */
export function cropAlike(project: Project, clipId: Id, partId?: Id): Project | null {
  const clip = need(project.clips, clipId, 'clip')
  if (!cropsDiffer(clip, project.media)) return null
  const lists = [...clip.parts.filter(({ id }) => id === partId), ...clip.parts]
    .map(({ effects }) => effects.filter(isCropping))
  const crops = lists.find((list) => list.length)
  if (crops?.length !== 1) return null
  const next = cropAll(project, clipId, crops[0]!)
  return cropsDiffer(need(next.clips, clipId, 'clip'), next.media) ? null : next
}

// Effects

function effectsAt(project: Project, place: Place) {
  const clip = need(project.clips, place.clipId, 'clip')
  if (place.partId === undefined) {
    return {
      effects: clip.finish, span: finishSpan(clip, project.media),
      length: joinedLengthOf(clip, project.media),
      put: (finish: Effect[]) => withClip(project, { ...clip, finish }),
    }
  }
  const part = need(clip.parts, place.partId, 'cut')
  return {
    effects: part.effects, span: part as Range, length: cutLength(part, project.media),
    put: (effects: Effect[]) =>
      withClip(project, { ...clip, parts: replaced(clip.parts, { ...part, effects }) }),
  }
}

/**
 * What `newEffect` needs to know about a place. `at` is the current moment on its clock. For a
 * cut, the effects of the whole clip count too, as its slow motion also slows the cut.
 */
export function effectContext(project: Project, place: Place,
  more: { at?: number; mediaId?: Id } = {}): EffectContext {
  const { span, effects, length } = effectsAt(project, place)
  const context = { span: span ?? { start: 0, end: 0 }, effects, length, ...more }
  if (!span) return context
  const later = place.partId === undefined ? [] : need(project.clips, place.clipId, 'clip').finish
  let pace = pacesThrough(clockOf(span, length), effects).at(-1)!
  // Times in the finish are on another clock.
  for (const one of later) if (one.type === 'slow' && !one.range) pace = slowedPace(pace, one.factor)
  return { ...context, pace }
}

function tidyEffect(effect: Effect): Effect {
  if ('range' in effect && effect.range) {
    const { start, end } = effect.range
    return { ...effect, range: { start: floorToMillisecond(start), end: floorToMillisecond(end) } }
  }
  if (effect.type === 'crop') return { ...effect, ...cropShares(effect) }
  return effect.type === 'fade-out'
    ? { ...effect, length: floorToMillisecond(effect.length) } : effect
}

function checkEffect(project: Project, effects: Effect[], id: Id, span: Range | null,
  length: number): void {
  const index = effects.findIndex((one) => one.id === id)
  checked(effectProblem(effects[index]!, project.media, span,
    span && lengthsThrough(clockOf(span, length), effects)[index]!))
}

function sorted(value: object): string {
  return JSON.stringify(Object.entries(value).toSorted())
}

function sameValues(one: object, other: object): boolean {
  return sorted(one) === sorted(other)
}

/** Adds an effect from `newEffect` as the last step, or before the one at `at`. */
export function addEffect(project: Project, place: Place, effect: Effect, at?: number): Project {
  const { effects, span, length, put } = effectsAt(project, place)
  const next = inserted(effects, tidyEffect(effect), at)
  checkEffect(project, next, effect.id, span, length)
  return put(next)
}

type Fields<E> = E extends Effect ? Partial<Omit<E, 'id' | 'type'>> : never
/**
 * New values for some of an effect's fields. `range: undefined` means the whole time, and
 * `font: undefined` the usual font.
 */
export type EffectChanges = Fields<Effect> | { range?: Range | undefined } | { font?: Font | undefined }

export function changeEffect(project: Project, place: Place, effectId: Id,
  changes: EffectChanges): Project {
  const { effects, span, length, put } = effectsAt(project, place)
  const old = need(effects, effectId, 'effect')
  const effect = { ...old, ...changes, id: old.id, type: old.type } as Effect
  if (effect.type === 'shake' && !effect.range) throw new EditError('Shake needs a time.')
  if (effect.type !== 'shake' && 'range' in effect && effect.range === undefined) delete effect.range
  if (effect.type === 'text' && effect.font === undefined) delete effect.font
  const tidy = tidyEffect(effect)
  if (sameValues(tidy, old)) return project
  const next = replaced(effects, tidy)
  checkEffect(project, next, effectId, span, length)
  return put(next)
}

export function removeEffect(project: Project, place: Place, effectId: Id): Project {
  const { effects, put } = effectsAt(project, place)
  return put(without(effects, effectId, 'effect'))
}

/** Moves an effect to a place in the list, counted from 0. Order matters. */
export function moveEffect(project: Project, place: Place, effectId: Id, to: number): Project {
  const { effects, put } = effectsAt(project, place)
  const next = moved(effects, effectId, to, 'effect')
  return next === effects ? project : put(next)
}

/** Puts the effects of one place in the order that works best. Equal ones keep theirs. */
export function sortEffects(project: Project, place: Place): Project {
  const { effects, put } = effectsAt(project, place)
  const next = inBestOrder(effects)
  return next.every((one, i) => one === effects[i]) ? project : put(next)
}

// Clips and the project

function named(name: string, what: string): string {
  if (!name.trim()) throw new EditError(`Give the ${what} a name.`)
  return name.trim()
}

export function renameProject(project: Project, name: string): Project {
  const next = named(name, 'project')
  return next === project.name ? project : updated(project, { name: next })
}

export function addClip(project: Project, clip: Clip, at?: number): Project {
  return updated(project, {
    clips: inserted(project.clips, { ...clip, name: named(clip.name, 'clip') }, at),
  })
}

export function renameClip(project: Project, clipId: Id, name: string): Project {
  const clip = need(project.clips, clipId, 'clip')
  const next = named(name, 'clip')
  return next === clip.name ? project
    : updated(project, { clips: replaced(project.clips, { ...clip, name: next }) })
}

export function removeClip(project: Project, clipId: Id): Project {
  const clips = without(project.clips, clipId, 'clip')
  if (!clips.length) throw new EditError('A project needs at least one clip.')
  return updated(project, { clips })
}

function fresh(effects: Effect[]): Effect[] {
  return effects.map((one) => ({ ...one, id: newId() }))
}

/** Puts a copy right after the clip. Pass an id to know the copy's. */
export function duplicateClip(project: Project, clipId: Id, copyId: Id = newId()): Project {
  const clip = need(project.clips, clipId, 'clip')
  const copy: Clip = {
    id: copyId, name: `${clip.name} copy`, finish: fresh(clip.finish),
    parts: clip.parts.map((part) => ({ ...part, id: newId(), effects: fresh(part.effects) })),
  }
  return addClip(project, copy, project.clips.indexOf(clip) + 1)
}

// Files

/** The file with this name, however its accents are stored and whatever its case. */
export function mediaNamed(project: Project, name: string): Media | undefined {
  const key = sameNameKey(name)
  return project.media.find((one) => sameNameKey(one.name) === key)
}

function checkMedia(project: Project, media: Media): void {
  checked(mediaProblem(media))
  const taken = mediaNamed({ ...project, media: project.media.filter((m) => m.id !== media.id) },
    media.name)
  if (taken) {
    throw new EditError(
      `There is already a file called ${taken.name}. Rename the new one, then add it again.`)
  }
}

/**
 * Adds a file. If the very same file is there already, the project stays the same: use
 * `mediaNamed` afterwards to get the one to use.
 */
export function addMedia(project: Project, media: Media): Project {
  const same = mediaNamed(project, media.name)
  if (same && same.name === media.name && same.size === media.size
      && same.lastModified === media.lastModified) return project
  // A new version of a font that no text uses takes its place.
  const spare = media.kind === 'font' && same?.kind === 'font' && !usedFiles(project).has(same.id)
  const others = spare ? project.media.filter((one) => one !== same) : project.media
  checkMedia({ ...project, media: others }, media)
  return updated(project, { media: [...others, media] })
}

/**
 * For facts learnt later, or when a file was moved, renamed or replaced. Cuts that end a moment
 * after the new end are shortened, and any left without two frames are lengthened. If one ends
 * later than that, it throws.
 */
export function updateMedia(project: Project, mediaId: Id,
  changes: Partial<Omit<Media, 'id'>>): Project {
  const old = need(project.media, mediaId, 'file')
  const media = { ...old, ...changes, id: mediaId }
  if (sameValues(media, old)) return project
  checkMedia(project, media)
  const all = replaced(project.media, media)
  const clips = project.clips.map((clip) => {
    for (const effect of [...clip.finish, ...clip.parts.flatMap((part) => part.effects)])
      if (fileIn(effect) === mediaId)
        checked(effectProblem(effect, all, null, null))
    const parts = clip.parts.map((part) => part.mediaId === mediaId ? refitted(part, all) : part)
    return settled({ ...clip, parts }, all)
  })
  return updated(project, { media: all, clips })
}

/**
 * After a change: drops the music and pictures whose last effect it removed. Otherwise they
 * would still be in the zip, and a new version of the same file would be refused for its name.
 * Fonts stay, so that people can try others and come back.
 */
export function forgetUnused(before: Project, after: Project): Project {
  if (!after.media.some((one) => one.kind !== 'recording')) return after
  const [was, is] = [usedFiles(before), usedFiles(after)]
  const media = after.media.filter((one) =>
    one.kind === 'recording' || one.kind === 'font' || is.has(one.id) || !was.has(one.id))
  return media.length === after.media.length ? after : { ...after, media }
}

export function removeMedia(project: Project, mediaId: Id): Project {
  const media = need(project.media, mediaId, 'file')
  const user = project.clips.find((clip) =>
    clip.parts.some((one) => one.mediaId === mediaId)
      || [...clip.finish, ...clip.parts.flatMap((part) => part.effects)].some((one) => fileIn(one) === mediaId))
  if (user) throw new EditError(`${media.name} is used in ${user.name}. Remove it there first.`)
  return updated(project, { media: without(project.media, mediaId, 'file') })
}
