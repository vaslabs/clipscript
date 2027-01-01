import { type Font, isBuiltIn } from './fonts.ts'
import { WHOLE_PICTURE } from './picture.ts'
import {
  clockOf, cutLength, firstFrameFrom, floorToMillisecond, formatTime, frameTime, joinedLengthOf,
  lengthsThrough, type Pace, pacesThrough, partLength, type Rate, tidyNumber, timeAt, watchedAt,
} from './time.ts'

export type Id = string
export type Project = {
  format: 'clipscript-project'
  /** As edited. See toStore. */
  version: 1
  id: Id
  name: string
  /** ISO 8601, like updatedAt. */
  createdAt: string
  updatedAt: string
  media: Media[]
  /** Several edits of the same footage; one script each. */
  clips: Clip[]
}
export type Media = {
  id: Id
  kind: MediaKind
  name: string
  size: number
  lastModified: number
  duration?: number
  width?: number
  height?: number
  fps?: [number, number]
  hasAudio?: boolean
  /** How many ticks a second the file counts its picture's times in. Slow motion depends on it. */
  timescale?: number
}
export type MediaKind = 'recording' | 'music' | 'image' | 'font'
export type Clip = { id: Id; name: string; parts: Part[]; finish: Effect[] }
export type Part = {
  id: Id; mediaId: Id; start: number; end: number; effects: Effect[]
  /** What should happen here, in words, for an agent that writes the script. */
  note?: string
}
export type Position = 'center' | 'top' | 'bottom' | 'left' | 'right'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export type Range = { start: number; end: number }
export type Animation = 'pop' | 'fade-in' | 'slide-up' | 'slide-down' | 'slide-left'
  | 'slide-right' | 'bounce' | 'typewriter' | 'none'
export type TextSize = 'small' | 'default' | 'big'
export type DenoiseMode = 'gentle' | 'strong' | 'voice'
export type Effect = { id: Id } & (
  | { type: 'slow'; factor: number; range?: Range }
  | { type: 'zoom'; amount: number; position: Position; range?: Range }
  /** The part to keep, as shares of the picture. */
  | { type: 'crop'; left: number; top: number; width: number; height: number }
  | { type: 'vertical'; fit: 'blur' | Position }
  | { type: 'text'; words: string; range?: Range; position: Position
      animation: Animation; size: TextSize; color: string
      /** Without one, it is Montserrat. */
      font?: Font }
  | { type: 'music'; mediaId: Id; volume: number }
  | { type: 'mute'; range?: Range }
  | { type: 'denoise'; mode: DenoiseMode }
  | { type: 'fade-out'; length: number }
  | { type: 'black-and-white'; range?: Range }
  | { type: 'logo'; mediaId: Id; size: number; position: Position }
  | { type: 'shake'; range: Range; strength: number }
  | { type: 'vhs'; strength: number; range?: Range }
  | { type: 'volume'; amount: number; range?: Range })
export type EffectType = Effect['type']

export const POSITIONS: readonly Position[] = ['center', 'top', 'bottom', 'left', 'right',
  'top-left', 'top-right', 'bottom-left', 'bottom-right']
export const ANIMATIONS: readonly Animation[] = ['pop', 'fade-in', 'slide-up', 'slide-down',
  'slide-left', 'slide-right', 'bounce', 'typewriter', 'none']
export const TEXT_SIZES: readonly TextSize[] = ['small', 'default', 'big']
export const DENOISE_MODES: readonly DenoiseMode[] = ['gentle', 'strong', 'voice']
export const MAX_PARTS = 100
export const TOO_MANY_PARTS = `A clip can have at most ${MAX_PARTS} cuts.`
/** In one list. The command line gives up at about 450 steps inside each other. */
export const MAX_EFFECTS = 200
export const TOO_MANY_EFFECTS = `A cut or a clip can have at most ${MAX_EFFECTS} effects.`
/** Line breaks, control characters and broken letters: a script can't hold them. */
export const UNWRITABLE = /[\p{Cc}\p{Cs}\u2028\u2029]/u

/** A file that isn't a usable project. The message is for people. */
export class ProjectError extends Error {
  override name = 'ProjectError'
}

/** A change that breaks a limit. The message is short and for people. */
export class EditError extends Error {
  override name = 'EditError'
}

/** The file that an effect needs, if any. */
export function fileIn(effect: Effect): Id | undefined {
  if ('mediaId' in effect) return effect.mediaId
  return effect.type === 'text' && effect.font && !isBuiltIn(effect.font) ? effect.font : undefined
}

export function usedFiles(project: Project): Set<Id> {
  return new Set(project.clips.flatMap((clip) =>
    [...clip.finish, ...clip.parts.flatMap((part) => part.effects)].flatMap((one) => fileIn(one) ?? [])))
}

/** Fonts stay in the list when no text uses them any more, but are not given away with the project. */
export function withoutSpareFonts(project: Project): Project {
  const used = usedFiles(project)
  const media = project.media.filter((one) => one.kind !== 'font' || used.has(one.id))
  return media.length === project.media.length ? project : { ...project, media }
}

// New things

export function newId(): Id {
  return crypto.randomUUID()
}

export function newProject(name: string): Project {
  const now = new Date().toISOString()
  return {
    format: 'clipscript-project', version: 1, id: newId(), name, createdAt: now,
    updatedAt: now, media: [], clips: [newClip('Clip 1')],
  }
}

export function newClip(name: string): Clip {
  return { id: newId(), name, parts: [], finish: [] }
}

export function newPart(mediaId: Id, start: number, end: number): Part {
  return {
    id: newId(), mediaId, start: floorToMillisecond(start), end: floorToMillisecond(end),
    effects: [],
  }
}

export type EffectContext = {
  /** The times of the place it goes to: a cut's own, or 0 to joinedLength for the finish. */
  span: Range
  /** The current moment. Text then lasts 2 s from here; without it, the whole time. */
  at?: number
  /** The file for music or a logo. */
  mediaId?: Id
  /** The effects that are there. */
  effects?: readonly Effect[]
  /** After all slow motion, which makes text cover less of the recording. */
  pace?: Pace
  /** How long the place is, if that is not exactly the time between start and end. */
  length?: number
}

/** As watched. */
const TEXT_SECONDS = 2
const SHAKE_SECONDS = 0.5

export function newEffect(type: EffectType, context: EffectContext): Effect {
  const { span, at } = context
  const id = newId()
  const lasting = (start: number, seconds: number): Range => {
    const range = {
      start: floorToMillisecond(start),
      end: floorToMillisecond(Math.min(start + seconds, span.end)),
    }
    if (start < span.start || range.end <= range.start)
      throw new EditError('Move to a moment inside the cut first.')
    return range
  }
  const file = (missing: string): Id => {
    if (!context.mediaId) throw new EditError(missing)
    return context.mediaId
  }
  /** From this moment to the end, or to the next one of its kind. */
  const fromNow = (): { range?: Range } => {
    const later = (context.effects ?? []).flatMap((one) => one.type === type && 'range' in one
      && one.range && at !== undefined && one.range.start > at ? [one.range.start] : [])
    const end = Math.min(span.end, ...later)
    return at === undefined || at <= span.start && end === span.end ? {}
      : { range: lasting(at, end - at) }
  }
  /** How much of the clock text covers. */
  const textSeconds = (from: number) => {
    const pace = context.pace
      ?? pacesThrough(clockOf(span, context.length ?? span.end - span.start), context.effects ?? []).at(-1)!
    return timeAt(pace, watchedAt(pace, from) + TEXT_SECONDS) - from
  }
  switch (type) {
    case 'slow': return { id, type, factor: 0.5, ...fromNow() }
    case 'zoom': return { id, type, amount: 2, position: 'center', ...fromNow() }
    case 'crop': return { id, type, ...WHOLE_PICTURE }
    case 'vertical': return { id, type, fit: 'center' }
    case 'text': return {
      id, type, words: '',
      ...(at === undefined ? {} : { range: lasting(at, textSeconds(at)) }),
      position: 'bottom', animation: 'pop', size: 'default', color: '#ffffff',
    }
    case 'music': return { id, type, mediaId: file('Choose a music file first.'), volume: 0.5 }
    case 'mute': return { id, type, ...fromNow() }
    case 'denoise': return { id, type, mode: 'gentle' }
    case 'fade-out': {
      const length = floorToMillisecond(context.length ?? span.end - span.start)
      return { id, type, length: length > 0 ? Math.min(1, length) : 1 }
    }
    case 'black-and-white': return { id, type, ...fromNow() }
    case 'logo': return {
      id, type, mediaId: file('Choose a picture first.'), size: 0.15, position: 'top-right',
    }
    case 'shake': return {
      id, type, range: lasting(at ?? span.start, SHAKE_SECONDS), strength: 0.03,
    }
    case 'vhs': return { id, type, strength: 0.5, ...fromNow() }
    case 'volume': return { id, type, amount: 2, ...fromNow() }
  }
}

// Limits. Each check gives a sentence for people, or null if all is well.

/** Names under which an exported zip has its own files. */
const OUR_FILES = ['project.json', 'read-me.md']

/** File names that are the same on some computers: other case, or accents stored apart. */
export function sameNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase().normalize('NFC')
}

/** Scripts find files by name in their own folder, and a zip holds them side by side. */
export function mediaNameProblem(name: string): string | null {
  if (!name.trim() || name === '.' || name === '..') return 'The file needs a name.'
  if (/[/\\]/.test(name) || UNWRITABLE.test(name)) {
    return 'The file name has a slash or a character that can\'t be used. '
      + 'Rename the file, then add it again.'
  }
  if (OUR_FILES.includes(sameNameKey(name)))
    return `A project already has its own ${name}. Rename the file, then add it again.`
  return null
}

function least(value: unknown, low: number): boolean {
  return value === undefined
    || typeof value === 'number' && Number.isFinite(value) && value >= low
}

/** The same rules whether a file is added or read back, so that a saved project always opens. */
export function mediaProblem(media: Media): string | null {
  const wrong = (what: string) => `The ${what} of ${media.name} is not valid.`
  const name = mediaNameProblem(media.name)
  if (name) return name
  // A script would take it for a color.
  if (media.kind === 'font' && !/\.(?:ttf|otf)$/i.test(media.name)) return `${media.name} is not a .ttf or .otf file.`
  if (media.size === undefined || !least(media.size, 0)) return wrong('size')
  if (media.lastModified === undefined || !least(media.lastModified, -Infinity))
    return wrong('date')
  if (!least(media.duration, 0)) return wrong('length')
  if (!least(media.width, 1)) return wrong('width')
  if (!least(media.height, 1)) return wrong('height')
  const fps: unknown = media.fps
  if (fps !== undefined && !(Array.isArray(fps) && fps.length === 2
    && fps.every((n) => Number.isSafeInteger(n) && n > 0))) return wrong('frame rate')
  if (!['undefined', 'boolean'].includes(typeof media.hasAudio)) return wrong('sound')
  return null
}

/** Some files, such as .mkv, keep times in whole milliseconds, so a frame may start this late. */
const LATE = 0.0005

/** Frames that start within these times count; the one on screen at the start does not. */
function hasTwoFrames({ start, end }: Range, fps: Rate): boolean {
  return frameTime(firstFrameFrom(start, fps) + 1, fps) + LATE < end - 1e-6
}

/**
 * Projects may have shorter cuts, from before this rule or before the frame rate was known, and
 * neither they nor their recording should be refused. The end moves to give such a cut two
 * frames, or the start if the recording ends there. Other cuts stay as they are.
 */
export function lengthened(part: Part, media: readonly Media[]): Part {
  const { fps, duration = Infinity } = media.find((one) => one.id === part.mediaId) ?? {}
  if (!fps || part.start < 0 || floorToMillisecond(part.end) <= floorToMillisecond(part.start)
      || part.end > duration + 1e-6
      || hasTwoFrames(part, fps)) return part
  const third = frameTime(firstFrameFrom(part.start, fps) + 2, fps)
  const longer = { ...part, end: floorToMillisecond(Math.max(part.end, Math.min(third, duration))) }
  if (hasTwoFrames(longer, fps)) return longer
  const lastButOne = Math.max(0, firstFrameFrom(longer.end - LATE - 1e-6, fps) - 2)
  return { ...longer, start: Math.min(part.start, floorToMillisecond(frameTime(lastButOne, fps))) }
}

export function partProblem(part: Part, media: readonly Media[]): string | null {
  const recording = media.find((one) => one.id === part.mediaId)
  if (recording?.kind !== 'recording') return 'The recording is missing.'
  const [start, end] = [part.start, part.end].map(floorToMillisecond) as [number, number]
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'That is not a time.'
  if (start < 0) return 'The start must be 00:00 or later.'
  if (end <= start) return 'The end must be after the start.'
  if (recording.duration !== undefined && end > recording.duration + 1e-6)
    return `The recording is only ${formatTime(recording.duration)} long.`
  // Published versions of make-video.sh never finish if a single frame is slowed and joined.
  if (recording.fps && !hasTwoFrames({ start, end }, recording.fps))
    return 'A cut needs at least two frames.'
  return null
}

function between(value: number, low: number, high: number, what: string): string | null {
  return value >= low && value <= high ? null : `${what} goes from ${low} to ${high}.`
}

function rangeProblem(range: Range, span: Range | null): string | null {
  const [start, end] = [range.start, range.end].map(floorToMillisecond) as [number, number]
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'That is not a time.'
  if (end <= start) return 'The end must be after the start.'
  if (!span) return start < 0 ? 'The start must be 00:00 or later.' : null
  return start < floorToMillisecond(span.start) || end > floorToMillisecond(span.end)
    ? `The time must be inside ${formatTime(span.start)} to ${formatTime(span.end)}.` : null
}

/**
 * Checks one effect. `span` holds the times it may use and `length` how long the video is at
 * this step, as watched. Both are null in the finish of a clip that has no cuts yet.
 */
export function effectProblem(effect: Effect, media: readonly Media[], span: Range | null,
  length: number | null): string | null {
  switch (effect.type) {
    case 'slow':
      return effect.range && rangeProblem(effect.range, span)
        || between(effect.factor, 0.1, 0.99, 'Slow motion')
    case 'zoom':
      return effect.range && rangeProblem(effect.range, span) || between(effect.amount, 1, 10, 'Zoom')
    case 'crop': {
      const { left, top, width, height } = effect
      return [left, top, width, height].map((one) => between(one, 0, 1, 'Crop')).find(Boolean)
        // Sums of such numbers may be a hair too big.
        ?? (Math.max(left + width, top + height) > 1 + 1e-9 ? 'A crop can\'t go past the edge of the picture.' : null)
    }
    case 'text':
      if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(effect.color))
        return 'The color must be a code such as #ffd400.'
      if (effect.font && !isBuiltIn(effect.font) && media.find((one) => one.id === effect.font)?.kind !== 'font')
        return 'The font is missing.'
      return effect.range ? rangeProblem(effect.range, span) : null
    case 'music': {
      const file = media.find((one) => one.id === effect.mediaId)
      if (file?.kind !== 'music' && file?.kind !== 'recording') return 'The music file is missing.'
      if (file.hasAudio === false) return `There is no sound in ${file.name}.`
      return between(effect.volume, 0, 1, 'The volume of music')
    }
    case 'fade-out': {
      const fade = floorToMillisecond(effect.length)
      if (!(fade > 0)) return 'The fade must be longer than 0 s.'
      if (length !== null && fade > floorToMillisecond(length))
        return `The fade can be at most ${floorToMillisecond(length)} s here.`
      return Number.isFinite(fade) ? null : 'The fade is too long.'
    }
    case 'logo':
      if (media.find((one) => one.id === effect.mediaId)?.kind !== 'image')
        return 'The picture is missing.'
      return between(effect.size, 0.01, 1, 'The size of a logo')
    case 'shake':
      return rangeProblem(effect.range, span) ?? between(effect.strength, 0.005, 0.1, 'Shake')
    case 'vhs':
      return effect.range && rangeProblem(effect.range, span) || between(effect.strength, 0, 1, 'VHS')
    case 'volume':
      return effect.range && rangeProblem(effect.range, span) || between(effect.amount, 0, 10, 'Volume')
    case 'mute':
    case 'black-and-white': return effect.range ? rangeProblem(effect.range, span) : null
    default: return null
  }
}

/** The times the finish of a clip may use, or null while it has no cuts. */
export function finishSpan(clip: Clip, media: readonly Media[]): Range | null {
  return clip.parts.length ? { start: 0, end: joinedLengthOf(clip, media) } : null
}

// Keeping times inside

/** Text needs at least this long to be noticed. */
const SHORTEST = 0.5

/**
 * The time of a text made to fit. What is still inside stays where it is. If too little would be
 * left to notice, it moves inside at its old length instead, so nobody's words disappear.
 */
function fitRange(range: Range, span: Range): Range {
  const inside = { start: Math.max(range.start, span.start), end: Math.min(range.end, span.end) }
  if (inside.start === range.start && inside.end === range.end) return range
  const length = range.end - range.start
  if (inside.end - inside.start >= Math.min(SHORTEST, length)) return inside
  const kept = Math.min(length, span.end - span.start)
  const start = Math.min(Math.max(range.start, span.start), span.end - kept)
  return { start: floorToMillisecond(start), end: floorToMillisecond(start + kept) }
}

/**
 * Effects made to fit after their cut or clip changed. Only text moves: a mute or a zoom is for
 * what happens at its time, so it goes when none of that is left.
 */
export function fitEffects(effects: Effect[], span: Range | null, length: number): Effect[] {
  if (effects.length > MAX_EFFECTS) throw new EditError(TOO_MANY_EFFECTS)
  if (!span) return effects
  const whole = { start: span.start, end: floorToMillisecond(span.end) }
  // Times first, as those of slow motion decide how long a fade can be.
  const fitted = effects.flatMap((effect) => {
    if (!('range' in effect && effect.range)) return effect
    const { start, end } = effect.range
    const range = effect.type === 'text' ? fitRange(effect.range, whole)
      : { start: Math.max(start, whole.start), end: Math.min(end, whole.end) }
    if (range.end <= range.start) return []
    return range.start === start && range.end === end ? effect : { ...effect, range }
  })
  const lengths = lengthsThrough(clockOf(span, length), fitted)
  return fitted.map((effect, i) => {
    if (effect.type !== 'fade-out') return effect
    const longest = floorToMillisecond(lengths[i]!)
    return effect.length > longest ? { ...effect, length: longest } : effect
  })
}

// Reading. Everything is copied field by field, so nothing unexpected gets through.

type Fields = Record<string, unknown>

class Reader {
  readonly where: string
  constructor(where: string) { this.where = where }

  fail(problem: string): never {
    const text = this.where ? problem[0]!.toLowerCase() + problem.slice(1) : problem
    throw new ProjectError(`This project is damaged: ${this.where && `${this.where}: `}${text}`)
  }

  fields(value: unknown): Fields {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      this.fail('Some information is missing.')
    return value as Fields
  }

  list(value: unknown, name: string): unknown[] {
    return Array.isArray(value) ? value : this.fail(`The ${name} are missing.`)
  }

  text(from: Fields, name: string): string {
    const value = from[name]
    return typeof value === 'string' ? value : this.fail(`The ${name} is missing.`)
  }

  id(from: Fields, name = 'id'): Id {
    const value = this.text(from, name)
    return /^[\w-]{1,64}$/.test(value) ? value : this.fail(`The ${name} is not valid.`)
  }

  date(from: Fields, name: string): string {
    const value = this.text(from, name)
    return Number.isNaN(Date.parse(value)) ? this.fail(`The ${name} is not a date.`) : value
  }

  number(from: Fields, name: string): number {
    const value = from[name]
    return typeof value === 'number' && Number.isFinite(value)
      ? value : this.fail(`The ${name} is not a valid number.`)
  }

  choice<T extends string>(from: Fields, name: string, choices: readonly T[]): T {
    const value = from[name] as T
    return choices.includes(value) ? value : this.fail(`The ${name} is unknown.`)
  }

  range(value: unknown): Range {
    const from = this.fields(value)
    return { start: this.number(from, 'start'), end: this.number(from, 'end') }
  }
}

function readMedia(value: unknown, read: Reader): Media {
  const from = read.fields(value)
  const media: Media = {
    id: read.id(from), kind: read.choice(from, 'kind', ['recording', 'music', 'image', 'font']),
    name: read.text(from, 'name'), size: read.number(from, 'size'),
    lastModified: read.number(from, 'lastModified'),
  }
  if (from.duration !== undefined) media.duration = read.number(from, 'duration')
  if (from.width !== undefined) media.width = read.number(from, 'width')
  if (from.height !== undefined) media.height = read.number(from, 'height')
  if (from.fps !== undefined) media.fps = [...read.list(from.fps, 'fps')] as [number, number]
  if (from.hasAudio !== undefined) media.hasAudio = from.hasAudio as boolean
  // Not worth refusing a project for: without it, a slowed frame may be one off.
  const timescale = from.timescale
  if (Number.isInteger(timescale) && Number(timescale) >= 100 && Number(timescale) <= 1e9)
    media.timescale = Number(timescale)
  const problem = mediaProblem(media)
  if (problem) read.fail(problem)
  return media
}

function readEffect(value: unknown, read: Reader): Effect {
  const from = read.fields(value)
  const id = read.id(from)
  const type = from.type as EffectType
  const when = () => from.range === undefined ? {} : { range: read.range(from.range) }
  switch (type) {
    case 'slow': return { id, type, factor: read.number(from, 'factor'), ...when() }
    case 'zoom': return {
      id, type, amount: read.number(from, 'amount'),
      position: read.choice(from, 'position', POSITIONS), ...when(),
    }
    case 'crop': return {
      id, type, left: read.number(from, 'left'), top: read.number(from, 'top'),
      width: read.number(from, 'width'), height: read.number(from, 'height'),
    }
    case 'vertical': return { id, type, fit: read.choice(from, 'fit', ['blur', ...POSITIONS]) }
    case 'text': return {
      id, type, words: read.text(from, 'words'), ...when(),
      position: read.choice(from, 'position', POSITIONS),
      animation: read.choice(from, 'animation', ANIMATIONS),
      size: read.choice(from, 'size', TEXT_SIZES), color: read.text(from, 'color'),
      ...(from.font !== undefined && { font: read.id(from, 'font') }),
    }
    case 'music': return {
      id, type, mediaId: read.id(from, 'mediaId'), volume: read.number(from, 'volume'),
    }
    case 'mute': return { id, type, ...when() }
    case 'denoise': return { id, type, mode: read.choice(from, 'mode', DENOISE_MODES) }
    case 'fade-out': return { id, type, length: read.number(from, 'length') }
    case 'black-and-white': return { id, type, ...when() }
    case 'logo': return {
      id, type, mediaId: read.id(from, 'mediaId'), size: read.number(from, 'size'),
      position: read.choice(from, 'position', POSITIONS),
    }
    case 'shake': return {
      id, type, range: read.range(from.range), strength: read.number(from, 'strength'),
    }
    case 'vhs': return { id, type, strength: read.number(from, 'strength'), ...when() }
    case 'volume': return { id, type, amount: read.number(from, 'amount'), ...when() }
    default: return read.fail('The effect is unknown.')
  }
}

function readEffects(value: unknown, where: string): Effect[] {
  const read = new Reader(where)
  const list = read.list(value, 'effects')
  if (list.length > MAX_EFFECTS) read.fail(TOO_MANY_EFFECTS)
  return list.map((one, i) => readEffect(one, new Reader(`${where}, effect ${i + 1}`)))
}

/**
 * Lengths used to be in milliseconds, and are now exact. Effects that fit either are no mistake:
 * they are made to fit. `rough` has the longest that a place was, and the times that go with it.
 */
function checkEffects(effects: Effect[], media: Media[], exact: Place, rough: Place,
  where: string): Effect[] {
  const span = rough.span && { ...rough.span, end: Math.max(rough.span.end, exact.span!.end) }
  const lengths = span && lengthsThrough(clockOf(span, Math.max(exact.length, rough.length)), effects)
  effects.forEach((effect, i) => {
    const problem = effectProblem(effect, media, span, lengths && lengths[i]!)
    if (problem) new Reader(`${where}, effect ${i + 1}`).fail(problem)
  })
  return fitEffects(effects, exact.span, exact.length)
}

type Place = { span: Range | null; length: number }

/** Without the files, lengths are in milliseconds. */
function roughLength(part: Part, media: readonly Media[]): number {
  return Math.max(partLength(part, media), partLength(part, []))
}

function readClip(value: unknown, media: Media[], where: string): Clip {
  const read = new Reader(where)
  const from = read.fields(value)
  const cuts = read.list(from.parts, 'cuts')
  if (cuts.length > MAX_PARTS) read.fail(TOO_MANY_PARTS)
  const parts = cuts.map((one, i): Part => {
    const here = `${where}, cut ${i + 1}`
    const inside = new Reader(here)
    const fields = inside.fields(one)
    const part = lengthened({
      id: inside.id(fields), mediaId: inside.id(fields, 'mediaId'),
      start: inside.number(fields, 'start'), end: inside.number(fields, 'end'),
      effects: readEffects(fields.effects, here),
      ...(fields.note !== undefined && { note: inside.text(fields, 'note') }),
    }, media)
    const problem = partProblem(part, media)
    if (problem) inside.fail(problem)
    const [exact, rough] = [media, []].map((known) => ({ span: part, length: cutLength(part, known) }))
    return { ...part, effects: checkEffects(part.effects, media, exact!, rough!, here) }
  })
  const finish = `${where}, finish`
  const clip = {
    id: read.id(from), name: read.text(from, 'name'), parts,
    finish: readEffects(from.finish, finish),
  }
  const span = finishSpan(clip, media)
  const rough = tidyNumber(parts.reduce((sum, part) => sum + roughLength(part, media), 0))
  return { ...clip, finish: checkEffects(clip.finish, media, { span, length: span?.end ?? 0 },
    { span: span && { start: 0, end: rough }, length: rough }, finish) }
}

/** A checked copy of a project from storage or a file. Throws ProjectError. */
export function parseProject(value: unknown): Project {
  const from = (typeof value === 'object' && value !== null ? value : {}) as Fields
  if (from.format !== 'clipscript-project')
    throw new ProjectError('This is not a Clipscript Studio project.')
  if (typeof from.version === 'number' && from.version > 3)
    throw new ProjectError('This project was made by a newer version of Clipscript Studio. '
      + 'Reload the page to get the latest version, then try again.')
  const read = new Reader('')
  if (from.version !== 1 && from.version !== 2 && from.version !== 3) read.fail('The version is not valid.')
  const media = read.list(from.media, 'files')
    .map((one, i) => readMedia(one, new Reader(`file ${i + 1}`)))
  const clips = read.list(from.clips, 'clips')
    .map((one, i) => readClip(one, media, `clip ${i + 1}`))
  const project: Project = {
    format: 'clipscript-project', version: 1, id: read.id(from), name: read.text(from, 'name'),
    createdAt: read.date(from, 'createdAt'), updatedAt: read.date(from, 'updatedAt'), media,
    // There is always something to edit.
    clips: clips.length ? clips : [newClip('Clip 1')],
  }
  if (new Set(media.map((one) => sameNameKey(one.name))).size < media.length)
    read.fail('Two files have the same name.')
  const ids = allIds(project)
  if (new Set(ids).size < ids.length) read.fail('Two things have the same id.')
  return project
}

const hasFont = (effects: readonly Effect[]) => effects.some((one) => one.type === 'text' && one.font)

/**
 * A project as it is stored. Older versions of Studio, perhaps still open in another tab, would
 * drop the fonts of texts and save the project without them. They refuse version 2 instead, and
 * those that know only the built-in fonts refuse version 3.
 */
export function toStore(project: Project): Omit<Project, 'version'> & { version: 1 | 2 | 3 } {
  if (project.media.some((one) => one.kind === 'font')) return { ...project, version: 3 }
  const needed = project.clips.some(({ finish, parts }) =>
    hasFont(finish) || parts.some((one) => hasFont(one.effects)))
  return needed ? { ...project, version: 2 } : project
}

function allIds(project: Project): Id[] {
  return [...project.media.map((one) => one.id), ...project.clips.flatMap((clip) => [
    clip.id, ...clip.finish.map((one) => one.id),
    ...clip.parts.flatMap((part) => [part.id, ...part.effects.map((one) => one.id)])])]
}
