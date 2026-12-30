/** Random projects made only with the edits a person can make, always the same for a seed. */
import {
  addClip, addEffect, addPart, changeEffect, EditError, moveEffect, movePart, type Place,
  removeEffect, removePart, retimePart, setShape,
} from '../../src/model/edit.ts'
import { cropProblem, sizeBefore } from '../../src/model/picture.ts'
import {
  ANIMATIONS, type Clip, DENOISE_MODES, type Effect, type EffectType, finishSpan, type Media,
  newClip, newEffect, newPart, newProject, POSITIONS, type Project, TEXT_SIZES,
} from '../../src/model/project.ts'

const TYPES: EffectType[] = ['slow', 'zoom', 'crop', 'vertical', 'text', 'music', 'mute', 'denoise',
  'fade-out', 'black-and-white', 'logo', 'shake', 'vhs', 'volume']
const WORDS = ['Skill issue', 'say "what"', 'back\\slash', '; not (a comment', 'two\nlines', 'Très bien!',
  'Ещё раз', '100% [real]', 'Again.', '  ']

export function randomNumbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

export function randomProject(random: () => number, media: Media[]): Project {
  const from = (low: number, high: number) => low + random() * (high - low)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const recordings = media.filter((one) => one.kind === 'recording')
  let project: Project = { ...newProject('Random'), media }
  project = addClip(project, newClip(pick(WORDS.slice(0, 5))), 0)
  const clipId = project.clips[0]!.id
  const clip = (): Clip => project.clips[0]!

  const anyPart = () => {
    const recording = pick(recordings)
    // At least two frames, wherever it starts.
    const [frames, seconds] = recording.fps!
    const least = Math.max(0.55, 2 * seconds / frames + 0.01)
    const start = random() < 0.2 ? 0 : from(0, recording.duration! - least - 0.05)
    const end = random() < 0.2 ? recording.duration! + 0.02
      : Math.min(recording.duration!, start + from(least, 6))
    return newPart(recording.id, start, end)
  }
  const place = (): Place =>
    random() < 0.4 ? { clipId } : { clipId, partId: pick(clip().parts).id }
  const effectsAt = ({ partId }: Place) =>
    partId ? clip().parts.find((one) => one.id === partId)!.effects : clip().finish
  const changes = (effect: Effect): object => {
    switch (effect.type) {
      case 'slow': {
        const factor = pick([0.1, 0.25, 1 / 3, 0.99, from(0.1, 0.99)])
        return { factor, ...(factor === 0.25 && { range: undefined }) }
      }
      case 'zoom': {
        const position = pick(POSITIONS)
        return { amount: from(1, 10), position, ...(position.startsWith('top') && { range: undefined }) }
      }
      case 'crop': {
        const [width, height] = [from(0.5, 1), from(0.5, 1)]
        return { width, height, left: from(0, 1 - width), top: from(0, 1 - height) }
      }
      case 'vertical': return { fit: pick(['blur', ...POSITIONS]) }
      case 'text': return {
        animation: pick(ANIMATIONS), size: pick(TEXT_SIZES), position: pick(POSITIONS),
        color: pick(['#ffffff', '#FFD400', '#0af']), ...(random() < 0.3 && { range: undefined }),
      }
      case 'music': return { volume: random() }
      case 'denoise': return { mode: pick(DENOISE_MODES) }
      case 'fade-out': return { length: from(0.01, 3) }
      case 'logo': return { size: from(0.01, 1), position: pick(POSITIONS) }
      case 'shake': return { strength: from(0.005, 0.1) }
      case 'vhs': return { strength: random() }
      case 'volume': return { amount: from(0, 10) }
      default: return {}
    }
  }
  const addAny = () => {
    const where = place()
    const span = where.partId ? clip().parts.find((one) => one.id === where.partId)!
      : finishSpan(clip(), media)!
    const type = pick(TYPES)
    const kind = type === 'logo' ? 'image' : 'music'
    let effect = newEffect(type, {
      span, at: from(span.start, span.end), mediaId: media.find((one) => one.kind === kind)!.id,
    })
    if (effect.type === 'text') effect = { ...effect, words: pick(WORDS) }
    project = addEffect(project, where, effect)
    if (random() < 0.7) project = changeEffect(project, where, effect.id, changes(effect))
  }
  const actions: (() => void)[] = [
    addAny, addAny, addAny, addAny,
    () => { project = addPart(project, clipId, anyPart()) },
    () => { project = movePart(project, clipId, pick(clip().parts).id, Math.floor(random() * 4)) },
    () => {
      const part = pick(clip().parts)
      project = retimePart(project, clipId, part.id,
        { start: part.start + from(-1, 1), end: part.end + from(-1, 1) })
    },
    () => { project = setShape(project, clipId, pick([null, 'blur', ...POSITIONS])) },
    () => { if (clip().parts.length > 1) project = removePart(project, clipId, pick(clip().parts).id) },
    () => {
      const where = place()
      const effects = effectsAt(where)
      if (!effects.length) return
      project = random() < 0.3 ? removeEffect(project, where, pick(effects).id)
        : moveEffect(project, where, pick(effects).id, Math.floor(random() * effects.length))
    },
  ]
  project = addPart(project, clipId, anyPart())
  /** Several crops of a small recording may leave less than the command line takes. */
  const tooSmall = () => [undefined, ...clip().parts].some((part) => {
    const where = { clipId, ...(part && { partId: part.id }) }
    return effectsAt(where).some((one) =>
      one.type === 'crop' && cropProblem(one, sizeBefore(project, where, one.id)!) !== null)
  })
  for (let i = 0; i < 14; i++) {
    const before = project
    try {
      pick(actions)()
      if (tooSmall()) project = before
    } catch (error) {
      // Refused, as it would be on screen; the project is as it was.
      if (!(error instanceof EditError)) throw error
    }
  }
  return project
}
