import {
  type Clip, type Effect, type Id, type Media, type Part, type Project, type Range, UNWRITABLE,
} from '../model/project.ts'
import { floorToMillisecond, formatTime, tidyNumber } from '../model/time.ts'
import { captionFits, shownWords } from '../render/caption.ts'
import { missingCharacter } from './characters.ts'

/** Why a clip can't become a script. The message is for people. */
export class ScriptProblem extends Error {
  override name = 'ScriptProblem'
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
  return `[${formatTime(start)} ${formatTime(end)}]`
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

/** Throws for a caption that the command line would refuse. */
function checkCaption(effect: Extract<Effect, { type: 'text' }>, frame: Frame): void {
  const missing = missingCharacter(shownWords(effect.words))
  if (missing) throw new ScriptProblem(`the caption font has no character ${missing}`)
  if (frame && !captionFits(effect, frame.width, frame.height))
    throw new ScriptProblem('the caption is too long to fit in the frame')
}

/** One step, or null if it does nothing yet. Options with their usual value are left out. */
function step(effect: Effect, media: readonly Media[], frame: Frame): string | null {
  const write = (...words: (string | false | undefined)[]) =>
    `(${[effect.type, ...words].filter(Boolean).join(' ')})`
  switch (effect.type) {
    case 'slow': return write(number(effect.factor))
    case 'zoom': return write(number(effect.amount),
      effect.position !== 'center' && `:${effect.position}`)
    case 'vertical': return write(effect.fit !== 'center' && `:${effect.fit}`)
    case 'text': {
      const words = shownWords(effect.words)
      if (!words) return null
      checkCaption(effect, frame)
      const color = effect.color.toLowerCase()
      return write(quoted(words), effect.range && range(effect.range),
        effect.position !== 'bottom' && `:${effect.position}`,
        effect.animation !== 'pop' && `:${effect.animation}`,
        effect.size !== 'default' && `:${effect.size}`,
        !['#ffffff', '#fff'].includes(color) && `"${color}"`)
    }
    case 'music': return write(fileName(media, effect.mediaId), number(effect.volume))
    case 'denoise': return write(effect.mode !== 'gentle' && `:${effect.mode}`)
    case 'fade-out': return write(`${number(floorToMillisecond(effect.length))}s`)
    case 'logo': return write(fileName(media, effect.mediaId),
      effect.size !== 0.15 && number(effect.size),
      effect.position !== 'top-right' && `:${effect.position}`)
    case 'shake': return write(range(effect.range),
      effect.strength !== 0.03 && number(effect.strength))
    case 'vhs': return write(effect.strength !== 0.5 && number(effect.strength))
    case 'volume': return write(number(effect.amount))
    case 'mute':
    case 'black-and-white': return write()
  }
}

/** (-> first step step), with everything after the first below it. */
function thread(first: string, next: readonly string[], indent: string): string {
  return `(-> ${[first, ...next].join(`\n${indent}    `)})`
}

function steps(effects: readonly Effect[], media: readonly Media[], frame: Frame): string[] {
  return effects.map((effect, i) => step(effect, media, frameAfter(frame, effects.slice(0, i))))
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
 * the clip has no cuts, too many effects, or a caption that is too long for the frame or has a
 * character that its font lacks. Lengths are estimated a little too large, so a caption that
 * would only just fit, in the smallest letters, is refused as well.
 */
export function generateScript(project: Project, clipId: Id): string {
  const clip = project.clips.find((one) => one.id === clipId)
  if (!clip) throw new ScriptProblem('This clip is no longer there.')
  if (!clip.parts.length)
    throw new ScriptProblem(`${clip.name} has no cuts yet, so there is no script to make.`)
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

function video(clip: Clip, media: readonly Media[], recordings: readonly Id[]): string {
  const frameOf = (part: Part): Frame => {
    const { width, height } = media.find((one) => one.id === part.mediaId)!
    return width && height ? { width, height } : null
  }
  // The first cut sets the size.
  const first = clip.parts[0]!
  const finish = steps(clip.finish, media, frameAfter(frameOf(first), first.effects))
  // Always joined, so that times in the finish count from 00:00.
  const indent = finish.length ? '      ' : '  '
  const parts = clip.parts.map((part) => indent + thread(
    `rec-${recordings.indexOf(part.mediaId) + 1}`,
    [`(cut ${range(part)})`, ...steps(part.effects, media, frameOf(part))], indent))
  const joined = `(join\n${parts.join('\n')})`
  return finish.length ? thread(joined, finish, '') : joined
}
