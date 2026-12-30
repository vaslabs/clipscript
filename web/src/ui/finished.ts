/** The finished clip on screen: the engine that plays it, and the moment it is at. */
import { batch, computed, signal } from '@preact/signals'
import type { Id } from '../model/project.ts'
import type { Preview, PreviewFiles, PreviewProblem, PreviewState } from '../render/preview.ts'
import type { RenderPlan } from '../render/plan.ts'
import { frameIn, keptFrame, type Moment, momentAt, rateOf, type Shown } from './moments.ts'

/** What the picture shows. Only a person changes it. */
export const view = signal<'recording' | 'clip'>('recording')

export const canvas = document.createElement('canvas')
canvas.setAttribute('role', 'img')
canvas.setAttribute('aria-label', 'Finished clip')

export const plan = signal<RenderPlan | null>(null)
export const frame = signal(0)
/** Also true from the moment that someone wants it to play. */
export const playing = signal(false)
export const skipping = signal(false)
export const skipsDenoise = signal(false)
export const problems = signal<readonly PreviewProblem[]>([])
/** True if people have been waiting long enough to wonder. */
export const slowToStart = signal(false)

export const time = computed(() => plan.value ? frame.value / rateOf(plan.value) : 0)

/** The cuts of the plan. */
let cuts: readonly Id[] = []
let preview: Preview | null = null
let audio: AudioContext | null = null
/**
 * Until the engine has this clip, the plan and the frame are already known, so that the clock
 * and all keys work. The engine then goes to that frame, and plays if someone wanted that.
 */
let ready = false
let toPlay = false
export const isReady = () => ready
/** The frame that the switch led to, until someone goes elsewhere. */
let entered: number | null = null

const PATIENCE = 400
let patience: ReturnType<typeof setTimeout> | undefined
export function waitFor(something: boolean): void {
  if (!something) {
    clearTimeout(patience)
    patience = undefined
    slowToStart.value = false
  } else patience ??= setTimeout(() => { slowToStart.value = true }, PATIENCE)
}

function onChange(state: PreviewState): void {
  if (!ready) return
  batch(() => {
    frame.value = state.frame
    playing.value = state.playing
    skipping.value = state.skipping
    skipsDenoise.value = state.skipsDenoise
    if (JSON.stringify(state.problems) !== JSON.stringify(problems.value)) problems.value = state.problems
    waitFor(state.preparing)
  })
}

/** Browsers only allow sound that begins with a click or a key press, so this has to run in one. */
function allowSound(): void {
  // The rate that the engine works with, see SAMPLE_RATE.
  audio ??= new AudioContext({ sampleRate: 48_000 })
  audio.resume().catch((error: unknown) => console.warn(error))
}

/** The clip is about to be shown at this moment, and plays from there if it is to play. */
export function enter(next: Shown | null, at: Moment, play: boolean): void {
  ready = false
  plan.value = next?.plan ?? null
  cuts = next?.cuts ?? []
  frame.value = next ? frameIn(next.plan, at.index, at.at) : 0
  entered = frame.value
  toPlay = play
  playing.value = play
  if (play) allowSound()
  waitFor(true)
}

const within = (next: RenderPlan, n: number) => Math.min(next.frameCount - 1, Math.max(0, Math.round(n)))

/** After every edit, also while the engine is still loading. The moment on screen stays. */
export function expect(next: Shown): void {
  const at = plan.value ? keptFrame({ plan: plan.value, cuts }, frame.value, next) : 0
  batch(() => {
    if (entered === frame.value) entered = at
    frame.value = at
    plan.value = next.plan
    cuts = next.cuts
  })
}

/** Shows this clip, or what an edit made of it. */
export function show(next: Shown, files: PreviewFiles, font: string, Engine: typeof Preview): void {
  audio ??= new AudioContext({ sampleRate: 48_000 })
  preview ??= new Engine({ canvas, audio, font, onChange })
  batch(() => {
    expect(next)
    const at = frame.value
    preview!.show(next.plan, files)
    // The engine stays at the same time of the clip.
    if (!ready || preview!.state.frame !== at) {
      ready = true
      preview!.seek(at)
    }
    if (toPlay) preview!.play()
    else waitFor(false)
    toPlay = false
  })
}

/** Stays where it is, but uses nothing while the recording is shown. */
export function rest(): void {
  toPlay = false
  playing.value = false
  waitFor(false)
  preview?.pause()
  audio?.suspend().catch((error: unknown) => console.warn(error))
}

export function close(): void {
  rest()
  preview?.close()
  preview = null
  ready = false
  entered = null
  batch(() => {
    plan.value = null
    problems.value = []
    skipping.value = false
  })
}

/** True if the picture is still where the switch led to. */
export const isWhereItBegan = () => entered !== null && frame.value === entered

/** The moment on screen, or the one that will be. */
export const moment = (): Moment | null =>
  plan.value ? momentAt(plan.value, Math.min(frame.value, plan.value.frameCount - 1)) : null

export function goTo(n: number): void {
  entered = null
  if (ready) preview!.seek(Math.round(n))
  else if (plan.value) frame.value = within(plan.value, n)
}

export function goToMoment(at: Moment): void {
  if (plan.value) goTo(frameIn(plan.value, at.index, at.at))
}

export function goToTime(seconds: number): void {
  if (plan.value) goTo(Math.floor(seconds * rateOf(plan.value) + 1e-4))
}

export function moveBy(seconds: number): void {
  goToTime(Math.max(0, time.value + seconds))
}

export function step(frames: number): void {
  entered = null
  pause()
  if (ready) preview!.step(frames)
  else goTo(frame.value + frames)
}

export function pause(): void {
  toPlay = false
  if (ready) preview!.pause()
  else playing.value = false
}

export function togglePlay(): void {
  if (playing.value) return pause()
  entered = null
  allowSound()
  if (ready) return preview!.play()
  toPlay = true
  playing.value = true
}

export const showAtRest = (text: Id | 'all' | null) => preview?.showAtRest(text)
