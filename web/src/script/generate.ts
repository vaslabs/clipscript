import {
  type Clip, type Effect, type Id, type Media, type Part, type Project, type Range, UNWRITABLE,
} from '../model/project.ts'
import {
  type Clock, effectRange, exactCuts, floorToMillisecond, frameCounts, joinedLengthOf, lengthsThrough, type Rate,
  scriptTime, tidyNumber,
} from '../model/time.ts'
import { captionFits, shownWords } from '../render/caption.ts'
import { missingCharacter } from './characters.ts'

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
type Frame = { width: number; height: number } | null

function frameAfter(frame: Frame, effects: readonly Effect[]): Frame {
  return effects.some((one) => one.type === 'vertical') ? { width: 1080, height: 1920 } : frame
}

type Text = Extract<Effect, { type: 'text' }>
/** Effects never change in place, and measuring a hundred long captions again takes a while. */
const checked = new WeakMap<Effect, Map<string, string | null>>()

/** Why the command line would refuse a caption, or null. */
function captionProblem(effect: Text, frame: Frame): string | null {
  const known = checked.get(effect) ?? new Map<string, string | null>()
  checked.set(effect, known)
  const key = `${frame?.width}x${frame?.height}`
  let problem = known.get(key)
  if (problem !== undefined) return problem
  const missing = missingCharacter(shownWords(effect.words))
  if (missing) problem = `the caption font has no character ${missing}`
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

function frameOf(part: Part, media: readonly Media[]): Frame {
  const { width, height } = media.find((one) => one.id === part.mediaId)!
  return width && height ? { width, height } : null
}

/** The first cut sets the size. */
function joinedFrame({ parts }: Clip, media: readonly Media[]): Frame {
  return parts[0] ? frameAfter(frameOf(parts[0], media), parts[0].effects) : null
}

/** Why the command line would refuse this effect where it is, as a sentence, or null. */
export function effectTrouble({ clips, media }: Project, place: { clipId: Id; partId?: Id },
  effectId: Id): string | null {
  const clip = clips.find((one) => one.id === place.clipId)
  const part = clip?.parts.find((one) => one.id === place.partId)
  if (!clip || (place.partId && !part)) return null
  const effects = part?.effects ?? clip.finish
  const index = effects.findIndex((one) => one.id === effectId)
  const effect = effects[index]
  if (effect?.type !== 'text' || !shownWords(effect.words)) return null
  const start = part ? frameOf(part, media) : joinedFrame(clip, media)
  const problem = captionProblem(effect, frameAfter(start, effects.slice(0, index)))
  return problem && `${problem[0]!.toUpperCase()}${problem.slice(1)}.`
}

/** (-> first step step), with everything after the first below it. */
function thread(first: string, next: readonly string[], indent: string): string {
  return `(-> ${[first, ...next].join(`\n${indent}    `)})`
}

function steps(effects: readonly Effect[], media: readonly Media[], frame: Frame, clock: Clock,
  partId?: Id): string[] {
  const lengths = lengthsThrough(clock, effects)
  return effects
    .map((effect, i) => step(effect, media, frameAfter(frame, effects.slice(0, i)),
      { ...clock, length: lengths[i]! }, partId))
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

function video(clip: Clip, media: readonly Media[], recordings: readonly Id[]): string {
  const joined = { start: 0, end: joinedLengthOf(clip, media) }
  const finish = steps(clip.finish, media, joinedFrame(clip, media),
    { exact: joined, seen: joined, rate: rateOf(clip.parts[0]!, media), length: joined.end })
  // Always joined, so that times in the finish count from 00:00.
  const indent = finish.length ? '      ' : '  '
  const cuts = exactCuts(clip, media)
  const parts = clip.parts.map((part, i) => {
    const exact = cuts[i]!
    const clock = { exact, seen: part, rate: rateOf(part, media), length: exact.length }
    const own = steps(part.effects, media, frameOf(part, media), clock, part.id)
    return indent + thread(`rec-${recordings.indexOf(part.mediaId) + 1}`,
      [`(cut ${range(clock.exact)})`, ...own], indent)
  })
  const all = `(join\n${parts.join('\n')})`
  return finish.length ? thread(all, finish, '') : all
}
