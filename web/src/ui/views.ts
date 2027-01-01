/**
 * The switch between the recording and the finished clip. The keys and buttons for playing work
 * on the one that is on screen.
 */
import { batch, computed, effect, signal, untracked } from '@preact/signals'
import { isBuiltIn } from '../model/fonts.ts'
import { type Clip, type Effect, fileIn, type Id, type Media, type Position, type Project } from '../model/project.ts'
import type { Recording } from '../media/source.ts'
import { sizeBefore } from '../model/picture.ts'
import { beforeCrop, planClip } from '../render/plan.ts'
import type { PreviewFiles } from '../render/preview.ts'
import { effectTrouble, ScriptProblem } from '../script/generate.ts'
import { whyNoScript } from '../script/why.ts'
import { framed, framedId } from './cropping.ts'
import * as finished from './finished.ts'
import { type Music, openExtra } from './extras.ts'
import { fetchFonts, fontsIn, loadedFonts } from './fonts.ts'
import { missing } from './kept.ts'
import { framesOf, type Shown } from './moments.ts'
import { chosenPlace, effectsIn, openEffect, scriptOf } from './panel.ts'
import * as player from './player.ts'
import {
  clip, cutAt, explain, leaveCut, project, quiet, recording, say, selected, selectedIndex, warningDone, wouldLose,
} from './studio.ts'
import { isOutdated } from './version.ts'

const { view } = finished

// Playing

export const playing = computed(() => view.value === 'clip' ? finished.playing.value : player.playing.value)
const now = () => view.value === 'clip' ? finished : player
export function togglePlay(): void {
  warningDone()
  if (view.value === 'clip' && trouble.value) return
  now().togglePlay()
}
export function pause(): void {
  warningDone()
  now().pause()
}
export function step(frames: number): void {
  warningDone()
  now().step(frames)
}
export function moveBy(seconds: number): void {
  warningDone()
  if (view.value === 'clip') finished.moveBy(seconds)
  else player.seek(player.time.value + seconds)
}

// Switching

/** `toEffect` goes on to where the open effect can be seen. Otherwise the moment stays. */
export function showClip(toEffect = false): void {
  if (view.value === 'clip') return
  const { parts } = clip.value!
  if (!parts.length)
    return say('Mark a cut first. The finished clip is your cuts, joined.', { bad: true })
  quiet()
  leaveCut()
  const at = player.time.value
  // O leaves the playhead at the end of the new cut, and nobody wants to see only that.
  const isEnd = (one: { end: number } | undefined) => one !== undefined && Math.abs(at - one.end) < 1e-6
  const inside = cutAt(at)
  const ended = inside < 0 ? parts.findIndex(isEnd) : isEnd(parts[inside]) ? inside : -1
  const index = ended >= 0 ? ended : inside >= 0 ? inside : Math.max(0, selectedIndex.value)
  const play = player.playing.value
  player.pause()
  followed = { id: toEffect ? null : openEffect.value, effect: chosenEffect(), times: timesOf(clip.value!) }
  batch(() => {
    finished.enter(planned(project.value!, clip.value!), { index, at: ended < 0 && inside >= 0 ? at : parts[index]!.start }, play)
    view.value = 'clip'
  })
}

export function showRecording(): void {
  if (view.value !== 'clip') return
  quiet()
  leaveCut()
  const play = finished.playing.value
  const moment = finished.moment()
  // Someone who only had a look goes on where they were.
  if (moment && !finished.isWhereItBegan()) player.seek(moment.at)
  finished.rest()
  view.value = 'recording'
  if (play) player.togglePlay()
}

export const switchView = () => view.value === 'clip' ? showRecording() : showClip()

// Showing the clip, again after every edit

/** Why there is nothing to see, if it isn't about one file or text. */
export const trouble = signal<string | null>(null)
export const canTryAgain = signal(false)
/** Music and logos of this clip that aren't in this browser. */
export const absent = signal<readonly Media[]>([])
/** Why there is no script, if a text can't be shown. */
export const unshown = signal<ScriptProblem | null>(null)

type Engine = typeof import('./engine.ts')
let engine: { parts: Engine; font: string } | null = null
let loading: Promise<{ parts: Engine; font: string }> | null = null
class NotLoaded extends Error {}
async function load() {
  try {
    const parts = await import('./engine.ts')
    engine = { parts, font: await parts.loadFont() }
    return engine
  } catch (error) {
    console.warn(error)
    throw new NotLoaded()
  }
}

/** What to do if a part of the editor didn't load, and whether trying again can help. */
export async function whyNotLoaded(what: string, to: string): Promise<{ text: string; again: boolean }> {
  if (!await isOutdated()) return { text: `${what}, because a part of the editor didn't load.`, again: true }
  const work = await wouldLose() ?? 'Your work is saved.'
  return { text: `There is a newer version of the editor. Reload the page to ${to}. ${work}`, again: false }
}

async function sayNotLoaded(mine: number): Promise<void> {
  const { text, again } = await whyNotLoaded("The finished clip can't be shown", 'see the finished clip')
  if (mine !== round) return
  batch(() => {
    canTryAgain.value = again
    trouble.value = text
  })
}

export function tryAgain(): void {
  const file = player.reader.value
  if (!file || !project.value || !clip.value) return
  trouble.value = null
  finished.waitFor(true)
  void refresh(project.value, clip.value, file)
}

/** Opened music and logos. Null if there is no such file, or it can't be used. */
const opened = new Map<Id, Blob | Music | null>()
let missingBefore = missing.peek()

async function openAll(media: readonly Media[], { openMusic }: Engine): Promise<void> {
  await Promise.all(media.map(async (one) => {
    opened.set(one.id, await openExtra(one, openMusic))
  }))
}

/** Null if it can't be made. `refresh` finds that out as well, and says why. */
function planned(from: Project, of: Clip): Shown | null {
  try { return planOf(from, of) } catch { return null }
}
/** While the part of a crop is chosen, the picture that it crops is shown. */
function planOf(from: Project, of: Clip): Shown {
  const usable = withoutTrouble(from, of)
  const plan = planClip(usable, of.id)
  const chosen = framed.value
  const size = chosen && sizeBefore(usable, chosen.place, chosen.crop.id)
  return { plan: size ? beforeCrop(plan, chosen.crop.id, size) : plan, cuts: of.parts.map((one) => one.id) }
}

/** What the engine was given last. */
let shown: { from: Project; of: Clip; file: Recording; missing: ReadonlySet<Id>; framed: Id | undefined } | null = null
let round = 0

async function refresh(from: Project, of: Clip, file: Recording): Promise<void> {
  const mine = ++round
  if (missing.value !== missingBefore) {
    // A file that was missing may have been chosen again.
    for (const [id, usable] of opened) if (!usable) opened.delete(id)
    missingBefore = missing.value
  }
  const used = new Set([...of.parts.flatMap((one) => one.effects), ...of.finish]
    .flatMap((one) => 'mediaId' in one ? [one.mediaId] : []))
  const extras = from.media.filter((one) => used.has(one.id))
  const own = from.media.filter((one) => one.kind === 'font' && fontsIn([of]).includes(one.id))
  if (!engine) {
    const next = planned(from, of)
    if (next) finished.expect(next)
  }
  try {
    // Without waiting if everything is here, so that an edit shows at once.
    const { parts, font } = engine ?? await (loading ??= load())
    const unopened = extras.filter((one) => !opened.has(one.id))
    if (unopened.length) await openAll(unopened, parts)
    const fonts = fontsIn([of]).filter((one) => !loadedFonts.peek().has(one))
    if (fonts.length && (await fetchFonts(fonts)).some(isBuiltIn)) {
      // So that undoing the font shows the clip anew, although it is the one from before.
      if (mine === round) shown = null
      throw new NotLoaded()
    }
    if (mine !== round || view.value !== 'clip') return
    for (const id of opened.keys()) if (!from.media.some((one) => one.id === id)) opened.delete(id)

    const isNew = shown?.from !== from || shown.of !== of || shown.file !== file || shown.missing !== missing.value
      || shown.framed !== framedId.value
    if (isNew || !finished.isReady()) {
      const other = shown !== null && shown.of.id !== of.id
      shown = { from, of, file, missing: missing.value, framed: framedId.value }
      const files: PreviewFiles = {
        recordings: new Map([[recording.value!.id, file]]),
        logos: new Map(extras.flatMap(({ id }) => {
          const one = opened.get(id)
          return one instanceof Blob ? [[id, one] as const] : []
        })),
        music: new Map(extras.flatMap(({ id }) => {
          const one = opened.get(id)
          return typeof one === 'function' ? [[id, one] as const] : []
        })),
      }
      batch(() => {
        trouble.value = null
        absent.value = [...extras.filter(({ id }) => !opened.get(id)), ...own.filter(({ id }) => !loadedFonts.peek().has(id))]
        finished.show(planOf(from, of), files, font, parts.Preview)
        if (other) finished.goTo(0)
      })
    }
    follow(from, of)
  } catch (error) {
    if (mine !== round) return
    loading = null
    finished.rest()
    if (error instanceof NotLoaded) return sayNotLoaded(mine)
    canTryAgain.value = false
    trouble.value = explain(error)
  }
}

/** The project without what can't be shown, so that the rest still can. */
function withoutTrouble(from: Project, of: Clip): Project {
  let all = true
  const usable = (effects: Effect[], partId?: Id) => effects.filter((one) => {
    if ('mediaId' in one) return Boolean(opened.get(one.mediaId))
    // Without someone's own font, only its text is left out.
    if (one.type === 'text' && fileIn(one) && !loadedFonts.peek().has(fileIn(one)!)) return false
    // The one whose part is chosen has to stay, so that it can be put right.
    if (one.id === framedId.value) return true
    const fine = effectTrouble(from, { clipId: of.id, ...(partId && { partId }) }, one.id) === null
    all &&= fine
    return fine
  })
  const next = { ...of, parts: of.parts.map((one) => ({ ...one, effects: usable(one.effects, one.id) })),
    finish: usable(of.finish) }
  const problem = all ? null : scriptOf(from, of.id)
  unshown.value = problem instanceof ScriptProblem ? problem : null
  return { ...from, clips: from.clips.map((one) => one.id === of.id ? next : one) }
}

export const unshownText = computed(() =>
  unshown.value && clip.value ? whyNoScript(clip.value, unshown.value) : null)

const chosenEffect = () =>
  effectsIn(clip.value!, chosenPlace()).find((one) => one.id === openEffect.value)

/** The effect that was open last time, to notice when it is opened or changed. */
let followed: { id: Id | null; effect: Effect | undefined; times: string } = { id: null, effect: undefined, times: '' }
const timesOf = ({ parts }: Clip) => JSON.stringify(parts.map(({ id, start, end }) => [id, start, end]))
const still = matchMedia('(prefers-reduced-motion: reduce)')

/** Goes to where the open effect can be seen, when it is opened or changed. */
function follow(from: Project, of: Clip): void {
  const [id, one] = [openEffect.value, chosenEffect()]
  const { id: idBefore, effect: before, times } = followed
  followed = { id, effect: one, times: timesOf(of) }
  finished.showAtRest(still.matches ? 'all' : one?.type === 'text' ? one.id : null)
  if (!one) return
  const wasOpened = id !== idBefore
  // New times of a cut can change its texts, but that isn't what the person is looking at.
  const wasChanged = before !== undefined && before !== one && times === followed.times
    && !finished.playing.value
  if (!wasOpened && !wasChanged) return
  const frames = framesOf(finished.plan.value!, of, from.media, chosenPlace(), one.id)
  if (!frames) return
  const [first, last] = frames
  if (finished.frame.value >= first && finished.frame.value <= last) return
  finished.pause()
  finished.goTo(one.type === 'fade-out' || one.type === 'shake' ? (first + last) / 2 : first)
}

effect(() => {
  const file = player.reader.value
  if (view.value !== 'clip') {
    if (!file) untracked(forget)
    return
  }
  const [from, of] = [project.value, clip.value]
  void [missing.value, openEffect.value, selected.value, framedId.value, loadedFonts.value]
  untracked(() => {
    if (!file || !from || !of) return forget()
    // Without cuts there is nothing to show.
    if (!of.parts.length) {
      finished.rest()
      view.value = 'recording'
    } else void refresh(from, of, file)
  })
})

/** The recording was closed. */
function forget(): void {
  round++
  finished.close()
  opened.clear()
  shown = null
  batch(() => {
    view.value = 'recording'
    trouble.value = null
    absent.value = []
    unshown.value = null
  })
}

// Another screen says so then, and nothing may go on playing behind it.
effect(() => { if (player.lost.value) untracked(finished.rest) })

// Its pictures may be gone because the file is.
effect(() => {
  if (finished.problems.value.some((one) => one.type === 'recording')) untracked(player.lookForFile)
})

/** Where a text on screen would be at another of the nine places. */
export function textAt(id: Id, position: Position) {
  const plan = finished.plan.value
  return plan && engine
    ? engine.parts.textAt(plan, finished.frame.value, engine.font, id, position) : undefined
}

/** The texts on screen and where they are, for the pointer. */
export function textsNow(): { id: Id; box: { x: number; y: number; width: number; height: number } }[] {
  const plan = finished.plan.value
  return plan && engine ? engine.parts.textsOn(plan, finished.frame.value, engine.font) : []
}
