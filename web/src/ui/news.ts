/** What a change of the cuts did to texts and other effects that are placed by time. */
import { type Clip, type Effect, finishSpan, type Id, type Media, type Project, type Range } from '../model/project.ts'
import { stepOf } from '../model/steps.ts'
import { formatTime, paceOf, timeAt, watchedAt } from '../model/time.ts'
import { quoted } from '../script/why.ts'
import { count, seconds } from './words.ts'

type Timed = Effect & { range: Range }

function timedIn(effects: readonly Effect[]): Map<Id, Timed> {
  return new Map(effects.flatMap((one) => 'range' in one && one.range
    && (one.type !== 'text' || one.words.trim()) ? [[one.id, one as Timed]] : []))
}

function timedTexts(effects: readonly Effect[]): Map<Id, Timed> {
  return timedIn(effects.filter(({ type }) => type === 'text'))
}

/** What the recording shows at a moment of the joined cuts. */
function shownAt({ parts }: Clip, media: readonly Media[], at: number): { part?: Id; at: number } {
  let start = 0
  for (const part of parts) {
    const pace = paceOf(part, media)
    const length = pace.at(-1)![1]
    if (at < start + length - 0.0005) return { part: part.id, at: timeAt(pace, at - start) }
    start += length
  }
  return { at: 0 }
}

/** An effect of the whole clip stays at its time, so the picture under it may be another one now. */
function onWholeClip(was: Clip, now: Clip, before: Project, after: Project): string {
  const old = timedIn(was.finish)
  const touched = [...timedIn(now.finish).values()].filter(({ id, range: { start } }) => {
    const range = old.get(id)?.range
    if (!range) return false
    const [one, other] = [shownAt(was, before.media, range.start), shownAt(now, after.media, start)]
    return range.start !== start || one.part !== other.part || Math.abs(one.at - other.at) > 0.02
  })
  const [first] = touched
  if (!first) return ''
  const moved = (one: Timed) => one.range.start !== old.get(one.id)!.range.start
  if (touched.length === 1)
    return ` ${first.type === 'text' ? quoted(first.words) : stepOf(first.type).name} ${moved(first) ? 'now' : 'still'} starts at ${
      formatTime(first.range.start)} in the clip.`
  const what = count(touched.length, touched.every(({ type }) => type === 'text') ? 'text' : 'effect')
  return touched.some(moved) ? ` ${what} on the whole clip now show at other moments.`
    : ` ${what} on the whole clip still start at the same times.`
}

/** Slow motion makes the text of a cut last longer. */
function inCut(was: Clip, now: Clip, partId: Id | undefined, media: readonly Media[]): string {
  const cut = ({ parts }: Clip) => parts.find((one) => one.id === partId)
  const effects = (clip: Clip) => cut(clip)?.effects ?? []
  const old = timedTexts(effects(was))
  const changed = [...timedTexts(effects(now)).values()].flatMap(({ id, range }) => {
    const before = old.get(id)?.range
    if (!before || before.start !== range.start || before.end !== range.end) return []
    const [from, to] = [was, now].map((one) => {
      const pace = paceOf(cut(one)!, media)
      return watchedAt(pace, range.end) - watchedAt(pace, range.start)
    })
    return Math.abs(from! - to!) > 0.05 ? [{ from: from!, to: to! }] : []
  })
  const [first] = changed
  if (!first) return ''
  return changed.length === 1 ? ` Its text now lasts ${seconds(first.to)}.`
    : ` Its ${changed.length} texts now last ${first.to > first.from ? 'longer' : 'shorter'}.`
}

/** Those whose time is not in this span any more. */
function lost(before: readonly Effect[], after: readonly Effect[], span: Range | null): Effect[] {
  const left = timedIn(after)
  return [...timedIn(before).values()].filter(({ id, range }) =>
    !left.has(id) && (!span || range.start >= span.end || range.end <= span.start))
}

/** Effects whose time isn't in their cut or in the clip any more. Someone who removes one knows it. */
function gone(was: Clip, now: Clip, media: readonly Media[]): string {
  const names = [
    ...now.parts.flatMap((one) =>
      lost(was.parts.find(({ id }) => id === one.id)?.effects ?? [], one.effects, one)),
    ...lost(was.finish, now.finish, finishSpan(now, media)),
  ].map(({ type }) => stepOf(type).name)
  if (!names.length) return ''
  return names.length === 1 ? ` ${names[0]} was removed, as its time was cut off.`
    : ` ${names.length} effects were removed, as their times were cut off.`
}

/** Sentences to add to the message about a change, each with a space before it, or nothing. */
export function textNews(before: Project, after: Project, clipId: Id, partId?: Id): string {
  const [was, now] = [before, after].map(({ clips }) => clips.find((one) => one.id === clipId))
  return was && now ? gone(was, now, after.media) + inCut(was, now, partId, after.media)
    + onWholeClip(was, now, before, after) : ''
}
