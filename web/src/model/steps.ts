/**
 * Every effect, in the order that works best. The panel, the place of a new effect and the
 * warnings all come from this list, so an effect is described only here.
 */
import type { Clip, Effect, EffectType, Media } from './project.ts'
import { cropsOfVertical, type Fit, isCropping, isUpright, isWhole, type Shaped, shapeAfter } from './picture.ts'
import { formatTime } from './time.ts'

export type NumberField = {
  kind: 'number'
  key: string
  label: string
  min: number
  /** Without it, the project decides: a fade can be as long as the clip. */
  max?: number
  /** The most its slider offers, if that is less than the limit. More can be typed. */
  slides?: number
  step: number
  as: 'times' | 'percent' | 'seconds'
}
export type Option = { value: string; label: string }
export type Field = NumberField | (
  | { kind: 'words'; key: string; label: string }
  | { kind: 'color'; key: string; label: string }
  | { kind: 'font'; key: 'font'; label: string }
  | { kind: 'position'; key: string; label: string }
  /** `optional`: without times, it lasts as long as the cut or clip. */
  | { kind: 'range'; key: 'range'; label: string; optional: boolean }
  /** `other`: the option that stands for every value that is not in the list. */
  | { kind: 'choice'; key: string; label: string; options: Option[]; other?: string }
  | { kind: 'list'; key: string; label: string; options: Option[] }
  /** All of a crop: its frame, shape and numbers. */
  | { kind: 'crop'; key: 'left'; label: string }
  | { kind: 'file'; key: 'mediaId'; label: string; file: 'music' | 'image' })

type Of<T extends EffectType> = Extract<Effect, { type: T }>
/** `shown`: a button. `more`: a button under More. `shape`: comes from Shape. */
type Offer = 'shown' | 'more' | 'shape'
export type Step<T extends EffectType = EffectType> = {
  type: T
  name: string
  /** One plain sentence. */
  about: string
  /** Where people can add it. An imported project may have it elsewhere, which also works. */
  cut?: Offer
  clip?: Offer
  /** A second one would only repeat the first, unless each has its own time. */
  once: boolean
  /** False if only the command line can do it. */
  inBrowser: boolean
  fields: Field[]
  /** Fields that make no sense for some values. */
  hides?: (effect: Of<T>, field: Field) => boolean
  /** A few words for the list. */
  summary: (effect: Of<T>, media: readonly Media[]) => string
  /** Something to know once it is open. */
  note?: (effect: Of<T>, inCut: boolean) => string | undefined
}

const plain = (value: string) => value.replaceAll('-', ' ')
const capital = (value: string) => value[0]!.toUpperCase() + value.slice(1)
const options = (...values: string[]): Option[] =>
  values.map((value) => ({ value, label: capital(plain(value)) }))
const nameOfFile = (media: readonly Media[], id: string) =>
  media.find((one) => one.id === id)?.name ?? 'file missing'
const position = (label = 'Position'): Field => ({ kind: 'position', key: 'position', label })
const percent = (value: number) => `${Number((value * 100).toFixed(1))}%`
const when: Field = { kind: 'range', key: 'range', label: 'When', optional: true }
const times = (value: number) => `${Number(value.toFixed(3))}×`

const step = <T extends EffectType>(one: Step<T>) => one as unknown as Step

export const STEPS: readonly Step[] = [
  step<'denoise'>({
    type: 'denoise', name: 'Reduce noise', about: 'Removes steady noise, such as a fan.',
    cut: 'more', clip: 'more', once: true, inBrowser: false,
    fields: [{ kind: 'choice', key: 'mode', label: 'Strength', options: [
      { value: 'gentle', label: 'Gentle' }, { value: 'strong', label: 'Strong' },
      { value: 'voice', label: 'Voices' }] }],
    summary: ({ mode }) => mode === 'voice' ? 'keeps only voices' : mode,
    note: ({ mode }) => mode === 'voice' ? 'Keeps only voices.'
      : mode === 'strong' ? 'Also takes quiet details.' : undefined,
  }),
  step<'volume'>({
    type: 'volume', name: 'Volume', about: 'Makes the sound louder or quieter.',
    cut: 'more', clip: 'more', once: true, inBrowser: true,
    fields: [{ kind: 'number', key: 'amount', label: 'Loudness', min: 0, max: 10, step: 0.1, as: 'times' }, when],
    summary: ({ amount }) => times(amount),
  }),
  step<'mute'>({
    type: 'mute', name: 'Mute', about: 'Removes the sound of the recording.',
    cut: 'shown', clip: 'more', once: true, inBrowser: true, fields: [when],
    summary: () => 'sound of the recording off',
    note: ({ range }, inCut) => `Removes the sound of ${inCut ? 'this cut' : 'the recording'}${
      range ? ' during this time' : ''}. Music ${inCut ? 'on the whole clip' : 'below it'} still plays.`,
  }),
  step<'slow'>({
    type: 'slow', name: 'Slow', about: 'Slow motion, sound included.',
    cut: 'shown', once: true, inBrowser: true,
    fields: [{ kind: 'number', key: 'factor', label: 'Speed', min: 0.1, max: 0.99, step: 0.01, as: 'times' }, when],
    summary: ({ factor }) => factor === 0.5 ? 'half speed' : `${times(factor)} speed`,
    note: ({ factor }) => factor < 0.3
      ? 'Very slow parts look choppy, because frames are repeated.' : undefined,
  }),
  step<'crop'>({
    type: 'crop', name: 'Crop', about: 'Keeps only a part of the picture.',
    cut: 'shown', clip: 'more', once: true, inBrowser: true,
    fields: [{ kind: 'crop', key: 'left', label: 'Part' }],
    summary: (crop) => isWhole(crop) ? 'whole picture' : `${percent(crop.width)} × ${percent(crop.height)}`,
  }),
  step<'zoom'>({
    type: 'zoom', name: 'Zoom', about: 'Makes the picture bigger, towards one side.',
    cut: 'shown', once: true, inBrowser: true,
    fields: [{
      kind: 'number', key: 'amount', label: 'Size', min: 1, max: 10, slides: 4, step: 0.1, as: 'times',
    }, position('Towards'), when],
    summary: ({ amount, position: to }) => `${times(amount)}, ${plain(to)}`,
    note: () => 'In the finished clip, you can also drag the picture.',
  }),
  step<'vertical'>({
    type: 'vertical', name: 'Vertical', about: 'Makes it 1080×1920, for phones.',
    cut: 'shape', clip: 'shape', once: true, inBrowser: true,
    fields: [
      { kind: 'choice', key: 'fit', label: 'Picture', other: 'center', options: [
        { value: 'center', label: 'Fill screen' }, { value: 'blur', label: 'Whole picture' }] },
      { kind: 'position', key: 'fit', label: 'Keep' },
    ],
    hides: ({ fit }, { kind }) => kind === 'position' && fit === 'blur',
    summary: ({ fit }) => fit === 'blur' ? 'whole picture, blurred edges' : `fills the screen, ${plain(fit)}`,
    note: (_, inCut) => inCut ? 'For this cut only. Shape, under Whole clip, sets all cuts.' : undefined,
  }),
  step<'black-and-white'>({
    type: 'black-and-white', name: 'Black and white', about: 'Takes the color out of the picture.',
    cut: 'more', clip: 'more', once: true, inBrowser: true, fields: [when],
    summary: () => '', note: () => 'Takes the color out of the picture.',
  }),
  step<'shake'>({
    type: 'shake', name: 'Shake', about: 'Shakes the picture for a moment, such as at a hit.',
    cut: 'more', once: false, inBrowser: true,
    fields: [{ kind: 'range', key: 'range', label: 'When', optional: false },
      { kind: 'number', key: 'strength', label: 'Strength', min: 0.005, max: 0.1, step: 0.005, as: 'percent' }],
    summary: ({ range }) => `${formatTime(range.start)} – ${formatTime(range.end)}`,
  }),
  step<'vhs'>({
    type: 'vhs', name: 'Old tape', about: 'Looks like an old video tape.',
    cut: 'more', clip: 'more', once: true, inBrowser: true,
    fields: [{ kind: 'number', key: 'strength', label: 'Strength', min: 0, max: 1, step: 0.05, as: 'percent' }, when],
    summary: ({ strength }) => percent(strength),
  }),
  step<'logo'>({
    type: 'logo', name: 'Logo', about: 'Shows a picture on top, all the time.',
    clip: 'shown', once: false, inBrowser: true,
    fields: [{ kind: 'file', key: 'mediaId', label: 'File', file: 'image' },
      { kind: 'number', key: 'size', label: 'Width', min: 0.01, max: 1, step: 0.01, as: 'percent' },
      position()],
    summary: ({ mediaId, position: at }, media) => `${nameOfFile(media, mediaId)}, ${plain(at)}`,
  }),
  step<'text'>({
    type: 'text', name: 'Text', about: 'Shows words on the picture.',
    cut: 'shown', clip: 'shown', once: false, inBrowser: true,
    fields: [
      { kind: 'words', key: 'words', label: 'Words' },
      { kind: 'range', key: 'range', label: 'When', optional: true },
      position(),
      { kind: 'font', key: 'font', label: 'Font' },
      { kind: 'choice', key: 'size', label: 'Size', options: [{ value: 'small', label: 'Small' },
        { value: 'default', label: 'Medium' }, { value: 'big', label: 'Big' }] },
      { kind: 'color', key: 'color', label: 'Color' },
      { kind: 'list', key: 'animation', label: 'Animation', options: options('pop', 'bounce',
        'fade-in', 'typewriter', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'none') },
    ],
    summary: ({ words }) => words.trim() ? `“${words.trim()}”` : 'no words yet',
  }),
  step<'music'>({
    type: 'music', name: 'Music', about: 'Plays a music file under the sound.',
    clip: 'shown', once: false, inBrowser: true,
    fields: [{ kind: 'file', key: 'mediaId', label: 'File', file: 'music' },
      { kind: 'number', key: 'volume', label: 'Volume', min: 0, max: 1, step: 0.05, as: 'percent' }],
    summary: ({ mediaId, volume }, media) => `${nameOfFile(media, mediaId)}, ${percent(volume)}`,
    note: () => 'Starts with the video and plays once. Add Mute to hear only the music.',
  }),
  step<'fade-out'>({
    type: 'fade-out', name: 'Fade out', about: 'Ends in black and silence.',
    clip: 'shown', once: true, inBrowser: true,
    fields: [{ kind: 'number', key: 'length', label: 'Length', min: 0.1, step: 0.1, as: 'seconds' }],
    summary: ({ length }) => `${length} s`,
  }),
]

/** Steps of the command line that aren't effects: Studio writes them for the cuts themselves. */
export const MADE_BY_CUTS = ['video', 'cut', 'join'] as const

const BY_TYPE = new Map(STEPS.map((one) => [one.type, one]))
export const stepOf = (type: EffectType): Step => BY_TYPE.get(type)!
const rank = (type: EffectType) => STEPS.indexOf(stepOf(type))

/** The buttons, most wanted first. */
const BUTTONS: EffectType[] = ['text', 'slow', 'zoom', 'crop', 'music', 'logo', 'fade-out', 'mute',
  'volume', 'denoise', 'shake', 'black-and-white', 'vhs']

export function offered(where: 'cut' | 'clip', more: boolean): Step[] {
  const all = BUTTONS.map(stepOf)
  return [...all.filter((one) => one[where] === 'shown'),
    ...all.filter((one) => more && one[where] === 'more')]
}

// Numbers as people read and type them

const SHOWN = { times, percent, seconds: (value: number) => `${Number(value.toFixed(3))} s` }

export function shownValue(field: Field, value: number): string {
  return field.kind === 'number' ? SHOWN[field.as](value) : String(value)
}

/** Null if it isn't a number. The unit may be left out. */
export function readValue(field: Field, typed: string): number | null {
  const match = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:[×x%s]|sec)?$/i.exec(typed.trim())
  if (!match || field.kind !== 'number') return null
  const value = Number(match[1]!.replace(',', '.'))
  return field.as === 'percent' ? Number((value / 100).toFixed(6)) : value
}

export function limitProblem(field: Field, value: number): string | null {
  if (field.kind !== 'number') return null
  const { label, min, max } = field
  if (value >= min && value <= (max ?? Infinity)) return null
  return max === undefined ? `${label} must be at least ${shownValue(field, min)}.`
    : `${label} goes from ${shownValue(field, min)} to ${shownValue(field, max)}.`
}

// Order

/** Where a new effect goes: before the first one that should come after it. */
export function bestPlace(effects: readonly Effect[], type: EffectType): number {
  const at = effects.findIndex((one) => rank(one.type) > rank(type))
  return at < 0 ? effects.length : at
}

/** What a crop of a vertical picture needs stays before it. */
export function inBestOrder(effects: readonly Effect[]): Effect[] {
  const kept = cropsOfVertical(effects)
  return [...effects.slice(0, kept),
    ...effects.slice(kept).toSorted((one, other) => rank(one.type) - rank(other.type))]
}

/** `sort`: put the list in the best order. `shape`: put Vertical in every cut, before its text.
 * `vertical`: make it vertical again. */
export type Warning = { text: string; fix?: 'sort' | 'shape' | 'vertical' }

const TOUCHES: Partial<Record<EffectType, { other: 'text' | 'music'; does: string }>> = {
  crop: { other: 'text', does: 'Crop also cuts into the text' },
  vertical: { other: 'text', does: 'Vertical also shrinks or crops the text' },
  shake: { other: 'text', does: 'Shake also moves the text' },
  vhs: { other: 'text', does: 'Old tape also changes the text' },
  mute: { other: 'music', does: 'Mute also silences the music' },
  denoise: { other: 'music', does: 'Reduce noise also changes the music' },
}

/** What an effect does if it comes after the fade. Black stays black for the ones left out. */
const AFTER_FADE: Partial<Record<EffectType, string>> = {
  text: 'The text stays bright while the rest fades out.',
  logo: 'The logo stays bright while the rest fades out.',
  music: 'The music does not fade out with the rest.',
  vhs: 'Runs after the fade out, so the end will not be fully dark.',
  slow: 'Also slows the fade out above it.',
}

/** Text without words isn't in the video yet. */
const counts = (type: EffectType) => (one: Effect) =>
  one.type === type && (one.type !== 'text' || one.words.trim() !== '')

const timesOf = (effect: Effect) => 'range' in effect ? effect.range : undefined

/** Whether two effects of one list are ever there at the same moment. */
function meet(one: Effect, other: Effect): boolean {
  const [a, b] = [timesOf(one), timesOf(other)]
  return !a || !b || a.start < b.end && b.start < a.end
}

/**
 * What a person may not expect from the place of an effect, or null. `effects` is the list it is
 * in: one of the clip's cuts, or its finish, which runs after everything in the cuts.
 */
export function orderWarning(clip: Clip, effects: readonly Effect[], index: number): Warning | null {
  const effect = effects[index]!
  const { type } = effect
  const above = effects.slice(0, index)
  const sorting = inBestOrder(effects).some((one, i) => one !== effects[i]) ? { fix: 'sort' as const } : {}
  if (isCropping(effect) && !effects.slice(index + 1).some((one) => one.type === 'vertical' || isCropping(one))) {
    // The first cut sets the size.
    const shape = shapeAfter(effects.slice(0, index + 1),
      effects === clip.finish && clip.parts[0] ? shapeAfter(clip.parts[0].effects) : null)
    if (shape && !isUpright(shape))
      return { text: 'Crop comes after Vertical, so the picture is no longer 9:16.', fix: 'vertical' }
  }
  const touches = TOUCHES[type]
  if (touches && !(effect.type === 'crop' && isWhole(effect))) {
    const { other, does } = touches
    const inCuts = effects === clip.finish
      && clip.parts.some((part) => part.effects.some(counts(other)))
    // Only moving it into the cuts helps, and that also puts it before this list's text.
    if (type === 'vertical' && inCuts && !above.some(isCropping)) return { text: `${does} in your cuts.`, fix: 'shape' }
    if (above.some((one) => counts(other)(one) && meet(one, effect))) return { text: `${does} above it.`, ...sorting }
    if (inCuts) return { text: `${does} in your cuts.` }
  }
  if (type !== 'fade-out' && above.some(counts('fade-out')))
    // A tape for a part of the time may be over by then.
    return { text: !(type === 'vhs' && effect.range) && AFTER_FADE[type] || 'Fade out usually comes last.', ...sorting }
  return null
}

// Shape

/** `cropped`: no longer 9:16. `picture` is missing if the cuts differ: some filled, some with the whole picture. */
export type Shape = { shape: 'original' | 'mixed' | 'cropped' | 'vertical'; picture?: 'center' | 'blur' }

export function shapeOf({ parts, finish }: Clip): Shape {
  const cuts: Shaped[] = parts.length ? parts.map((part) => shapeAfter(part.effects)) : [null]
  const shapes = cuts.map((one) => shapeAfter(finish, one))
  if (shapes.every((one) => one === null)) return { shape: 'original' }
  if (shapes.some((one) => one && !isUpright(one))) return { shape: 'cropped' }
  if (shapes.includes(null)) return { shape: 'mixed' }
  const pictures = new Set(shapes.map((one) => one!.fit as Fit).map((one) => one === 'blur' ? 'blur' as const : 'center' as const))
  return pictures.size > 1 ? { shape: 'vertical' } : { shape: 'vertical', picture: [...pictures][0]! }
}
