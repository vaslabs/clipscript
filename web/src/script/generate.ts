import {
  type Clip, type Effect, type Id, type Media, type Part, type Project, type Range, UNWRITABLE,
} from '../model/project.ts'
import {
  type Clock, effectRange, exactCuts, floorToMillisecond, frameCounts, joinedLengthOf, lengthsThrough, type Rate,
  scriptTime, tidyNumber,
} from '../model/time.ts'
import { cropProblem, cropShares, type Size, sizeBefore, sizesThrough } from '../model/picture.ts'
import { captionFits, shownWords } from '../render/caption.ts'
import { isBuiltIn } from '../model/fonts.ts'
import { missingText, rulerOf } from '../render/rulers.ts'

/** Why a clip can't become a script. The message is for people. */
export class ScriptProblem extends Error {
  override name = 'ScriptProblem'
  /**
   * The effect it is about, if it is about one. Without `partId`, it is in the finish. With only
   * `partId`, it is about the cut itself.
   */
  readonly at: { partId?: Id; effectId?: Id } | undefined
  constructor(message: string, at?: ScriptProblem['at']) {
    super(message)
    this.at = at
  }
}

const LINE_BREAKS = new RegExp(`${UNWRITABLE.source}+`, 'gu')
/** The command line stops after working out this many values. */
const MAX_EVALUATIONS = 10_000

function quoted(text: string): string {
  return `"${text.replace(LINE_BREAKS, ' ').replace(/[\\"]/g, '\\$&')}"`
}

/** Plain decimals: no exponents, no trailing zeros. */
function number(value: number): string {
  return tidyNumber(value).toFixed(6).replace(/\.?0+$/, '')
}

function range({ start, end }: Range): string {
  return `[${scriptTime(start)} ${scriptTime(end)}]`
}

function effectTimes(times: Range, { exact, seen, rate }: Clock): string {
  return range(effectRange(times, seen, exact, rate))
}

function fileName(media: readonly Media[], id: Id): string {
  const file = media.find((one) => one.id === id)
  if (!file) throw new ScriptProblem('A file this clip uses is missing.')
  return quoted(file.name)
}

export { shownWords }

/** The picture's size, or null if it isn't known yet. */
type Frame = Size | null

type Text = Extract<Effect, { type: 'text' }>
/** Effects never change in place, and measuring a hundred long captions again takes a while. */
const checked = new WeakMap<Effect, Map<string, string | null>>()

/** Why the command line would refuse a caption, or null. Null too while its font isn't loaded. */
function captionProblem(effect: Text, frame: Frame): string | null {
  const known = checked.get(effect) ?? new Map<string, string | null>()
  checked.set(effect, known)
  const key = `${frame?.width}x${frame?.height}`
  let problem = known.get(key)
  if (problem !== undefined) return problem
  const ruler = rulerOf(effect.font)
  if (!ruler) return null
  const missing = ruler.missing(shownWords(effect.words))
  if (missing) problem = missingText(ruler, missing)
  else if (frame && !captionFits(effect, frame.width, frame.height))
    problem = 'the caption is too long to fit in the frame'
  else problem = null
  known.set(key, problem)
  return problem
}

/** One step, or null if it does nothing yet. Options with their usual value are left out. */
function step(effect: Effect, media: readonly Media[], frame: Frame, clock: Clock,
  partId?: Id): string | null {
  const write = (...words: (string | false | undefined)[]) =>
    `(${[effect.type, ...words].filter(Boolean).join(' ')})`
  switch (effect.type) {
    case 'slow':
      return write(number(effect.factor), effect.range && effectTimes(effect.range, clock))
    case 'zoom': return write(number(effect.amount),
      effect.position !== 'center' && `:${effect.position}`,
      effect.range && effectTimes(effect.range, clock))
    case 'crop': {
      const problem = frame && cropProblem(effect, frame)
      if (problem) throw new ScriptProblem(problem, { ...(partId && { partId }), effectId: effect.id })
      const { left, top, width, height } = cropShares(effect)
      return write(...[left, top, width, height].map(number))
    }
    case 'vertical': return write(effect.fit !== 'center' && `:${effect.fit}`)
    case 'text': {
      const words = shownWords(effect.words)
      if (!words) return null
      const problem = captionProblem(effect, frame)
      if (problem)
        throw new ScriptProblem(problem, { ...(partId && { partId }), effectId: effect.id })
      const color = effect.color.toLowerCase()
      return write(quoted(words), effect.range && effectTimes(effect.range, clock),
        effect.position !== 'bottom' && `:${effect.position}`,
        effect.animation !== 'pop' && `:${effect.animation}`,
        effect.size !== 'default' && `:${effect.size}`, 
        effect.font && (isBuiltIn(effect.font) ? `:${effect.font}` : fileName(media, effect.font)),
        !['#ffffff', '#fff'].includes(color) && `"${color}"`)
    }
    case 'music': return write(fileName(media, effect.mediaId), number(effect.volume))
    case 'denoise': return write(effect.mode !== 'gentle' && `:${effect.mode}`)
    case 'fade-out': return write(
      `${number(Math.min(floorToMillisecond(effect.length), clock.length))}s`)
    case 'logo': return write(fileName(media, effect.mediaId),
      effect.size !== 0.15 && number(effect.size),
      effect.position !== 'top-right' && `:${effect.position}`)
    case 'shake': return write(effectTimes(effect.range, clock),
      effect.strength !== 0.03 && number(effect.strength))
    case 'vhs': return write(effect.strength !== 0.5 && number(effect.strength),
      effect.range && effectTimes(effect.range, clock))
    case 'volume':
      return write(number(effect.amount), effect.range && effectTimes(effect.range, clock))
    case 'mute':
    case 'black-and-white': return write(effect.range && effectTimes(effect.range, clock))
  }
}

/** Why the command line would refuse this effect where it is, as a sentence, or null. */
export function effectTrouble(project: Project, place: { clipId: Id; partId?: Id },
  effectId: Id): string | null {
  const clip = project.clips.find((one) => one.id === place.clipId)
  const part = clip?.parts.find((one) => one.id === place.partId)
  if (!clip || (place.partId && !part)) return null
  const effect = (part?.effects ?? clip.finish).find((one) => one.id === effectId)
  if (effect?.type !== 'crop' && (effect?.type !== 'text' || !shownWords(effect.words))) return null
  const size = sizeBefore(project, place, effectId)
  const problem = effect.type === 'text' ? captionProblem(effect, size) : size && cropProblem(effect, size)
  return problem && `${problem[0]!.toUpperCase()}${problem.slice(1)}.`
}

/** (-> first step step), with everything after the first below it. */
function thread(first: string, next: readonly string[], indent: string): string {
  return `(-> ${[first, ...next].join(`\n${indent}    `)})`
}

/** What to write for an effect that the command line would refuse. */
type Refused = (effect: Effect, problem: ScriptProblem) => string
const stop: Refused = (_, problem) => { throw problem }

function steps(clip: Clip, part: Part | undefined, media: readonly Media[], clock: Clock,
  refused: Refused): string[] {
  const effects = part?.effects ?? clip.finish
  const frames = sizesThrough(clip, part, media)
  const lengths = lengthsThrough(clock, effects)
  return effects
    .map((effect, i) => {
      try {
        return step(effect, media, frames[i]!, { ...clock, length: lengths[i]! }, part?.id)
      } catch (error) {
        if (error instanceof ScriptProblem) return refused(effect, error)
        throw error
      }
    })
    .filter((one) => one !== null)
}

/**
 * At least as many values as the command line works out: every word and bracket. A step's name
 * stands for the video it is given.
 */
function evaluations(code: string): number {
  return code.replace(/"(?:[^"\\]|\\.)*"/g, 'x').replaceAll('(->', '(')
    .match(/[([]|[^\s()[\]]+/g)!.length
}

/**
 * The script the command line makes this clip from. Throws ScriptProblem, with the reason, if
 * the clip has no cuts, too many effects, a cut that is too short for the clip's frame rate, or
 * a caption that is too long for the frame or has a character that its font lacks. Lengths of
 * captions are estimated a little too large, so one that would only just fit, in the smallest
 * letters, is refused as well.
 */
export function generateScript(project: Project, clipId: Id): string {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip) throw new ScriptProblem('This clip is no longer there.')
  if (!clip.parts.length)
    throw new ScriptProblem(`${clip.name} has no cuts yet, so there is no script to make.`)
  checkFrames(clip, project.media)
  const recordings = [...new Set(clip.parts.map((part) => part.mediaId))]
  const lines = [
    `; ${`${clip.name}, made with Clipscript Studio`.replace(LINE_BREAKS, ' ')}`,
    ...recordings.map((id, i) => `(def rec-${i + 1} (video ${fileName(project.media, id)}))`),
    '', video(clip, project.media, recordings), '']
  // The first line is a comment.
  if (evaluations(lines.slice(1).join('\n')) > MAX_EVALUATIONS)
    throw new ScriptProblem(`${clip.name} has too many effects for one script.`)
  return lines.join('\n')
}

function rateOf(part: Part, media: readonly Media[]): Rate | undefined {
  return media.find((one) => one.id === part.mediaId)?.fps
}

/**
 * The first cut sets the frame rate, and a cut may have only one frame at it. ffmpeg doesn't know
 * how long a single frame lasts, so the next cut starts too early. Often nothing is lost, but
 * with a few such cuts frames are, and with slow motion the command line may never end. So this
 * is a precaution. After the last cut nothing follows.
 */
function checkFrames(clip: Clip, media: readonly Media[]): void {
  const { parts } = clip
  const rate = rateOf(parts[0]!, media)
  if (!rate) return
  const fps = rate[0] / rate[1]
  const counts = frameCounts(exactCuts(clip, media).map((one) => one.watched), fps)
  const short = counts.findIndex((count, i) => count === 1 && i < parts.length - 1)
  if (short < 0) return
  throw new ScriptProblem(`Cut ${short + 1} is too short. This clip has the frame rate of its first `
    + `cut, ${Number(fps.toFixed(2))} fps, and there it would be a single frame. Make it longer.`,
    { partId: parts[short]!.id })
}

/** A clip as its script has it. `times` is what `cut` gets. */
type Pieces = { cuts: { times: string; steps: string[] }[]; finish: string[] }

function pieces(clip: Clip, media: readonly Media[], refused: Refused): Pieces {
  const joined = { start: 0, end: joinedLengthOf(clip, media) }
  const exact = exactCuts(clip, media)
  // The finish comes first: if several effects are wrong, its problem is the one to report.
  const finish = clip.parts.length ? steps(clip, undefined, media,
    { exact: joined, seen: joined, rate: rateOf(clip.parts[0]!, media), length: joined.end }, refused) : []
  const cuts = clip.parts.map((part, i) => {
    const clock = { exact: exact[i]!, seen: part, rate: rateOf(part, media), length: exact[i]!.length }
    return { times: range(clock.exact), steps: steps(clip, part, media, clock, refused) }
  })
  return { cuts, finish }
}

/**
 * The times and steps of a clip's script, also if there is no script yet: an effect that stops it
 * is put in words, with the reason.
 */
export function scriptPieces(project: Project, clipId: Id): Pieces {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip) return { cuts: [], finish: [] }
  return pieces(clip, project.media, (effect, { message }) =>
    `a ${effect.type} that needs a change${
      effect.type === 'text' ? `, ${quoted(shownWords(effect.words))}` : ''}: ${message}`)
}

function video(clip: Clip, media: readonly Media[], recordings: readonly Id[]): string {
  const { cuts, finish } = pieces(clip, media, stop)
  // Always joined, so that times in the finish count from 00:00.
  const indent = finish.length ? '      ' : '  '
  const parts = clip.parts.map((part, i) => indent
    + thread(`rec-${recordings.indexOf(part.mediaId) + 1}`,
      [`(cut ${cuts[i]!.times})`, ...cuts[i]!.steps], indent))
  const all = `(join\n${parts.join('\n')})`
  return finish.length ? thread(all, finish, '') : all
}
