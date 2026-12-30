/** What a change of the cuts did to texts that are placed by time. */
import type { Clip, Effect, Id, Media, Project, Range } from '../model/project.ts'
import { cutLength, formatTime, lengthAfter, partLength } from '../model/time.ts'
import { quoted } from '../script/why.ts'
import { count, seconds } from './words.ts'

type Timed = Extract<Effect, { type: 'text' }> & { range: Range }

function timedTexts(effects: readonly Effect[]): Map<Id, Timed> {
  return new Map(effects.flatMap((one) =>
    one.type === 'text' && one.range && one.words.trim() ? [[one.id, one as Timed]] : []))
}

/** What the recording shows at a moment of the joined cuts. */
function shownAt({ parts }: Clip, media: readonly Media[], at: number): { part?: Id; at: number } {
  let start = 0
  for (const part of parts) {
    const length = partLength(part, media)
    if (at < start + length - 0.0005)
      return { part: part.id, at: part.start + (at - start) * cutLength(part, media) / length }
    start += length
  }
  return { at: 0 }
}

/** Text on the whole clip stays at its time, so the picture under it may be another one now. */
function onWholeClip(was: Clip, now: Clip, before: Project, after: Project): string {
  const old = timedTexts(was.finish)
  const touched = [...timedTexts(now.finish).values()].filter(({ id, range: { start } }) => {
    const range = old.get(id)?.range
    if (!range) return false
    const [one, other] = [shownAt(was, before.media, range.start), shownAt(now, after.media, start)]
    return range.start !== start || one.part !== other.part || Math.abs(one.at - other.at) > 0.02
  })
  const [first] = touched
  if (!first) return ''
  const moved = (one: Timed) => one.range.start !== old.get(one.id)!.range.start
  if (touched.length === 1)
    return ` ${quoted(first.words)} ${moved(first) ? 'now' : 'still'} starts at ${
      formatTime(first.range.start)} in the clip.`
  return touched.some(moved) ? ` ${count(touched.length, 'text')} on the whole clip now show at other moments.`
    : ` ${count(touched.length, 'text')} on the whole clip still start at the same times.`
}

/** Slow motion makes the text of a cut last longer. */
function inCut(was: Clip, now: Clip, partId: Id | undefined): string {
  const effects = ({ parts }: Clip) => parts.find((one) => one.id === partId)?.effects ?? []
  const old = timedTexts(effects(was))
  const changed = [...timedTexts(effects(now)).values()].flatMap(({ id, range }) => {
    const before = old.get(id)?.range
    if (!before || before.start !== range.start || before.end !== range.end) return []
    const [from, to] = [was, now].map((one) => lengthAfter(range.end - range.start, effects(one)))
    return Math.abs(from! - to!) > 0.05 ? [{ from: from!, to: to! }] : []
  })
  const [first] = changed
  if (!first) return ''
  return changed.length === 1 ? ` Its text now lasts ${seconds(first.to)}.`
    : ` Its ${changed.length} texts now last ${first.to > first.from ? 'longer' : 'shorter'}.`
}

/** Sentences to add to the message about a change, each with a space before it, or nothing. */
export function textNews(before: Project, after: Project, clipId: Id, partId?: Id): string {
  const [was, now] = [before, after].map(({ clips }) => clips.find((one) => one.id === clipId))
  return was && now ? inCut(was, now, partId) + onWholeClip(was, now, before, after) : ''
}
