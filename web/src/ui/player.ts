/** The recording on screen: one <video>, and the current moment that everything follows. */
import { signal } from '@preact/signals'
import { canRead } from './files.ts'
import type { CantOpenReason, Recording } from '../media/source.ts'
import { firstFrameFrom, floorToMillisecond, frameAt, frameTime, type Rate } from '../model/time.ts'

export const video = document.createElement('video')
video.preload = 'auto'
video.playsInline = true
video.disablePictureInPicture = true
video.tabIndex = -1
video.setAttribute('aria-label', 'Recording')
/** Covers the player with a picture from our own reader, where the player can't show it. */
export const still = document.createElement('canvas')
still.className = 'still'
still.hidden = true
still.setAttribute('aria-hidden', 'true')

/** The start of the frame on screen, in seconds. */
export const time = signal(0)
export const playing = signal(false)
export const duration = signal(0)
export const shape = signal<{ width: number; height: number; rate: Rate } | null>(null)
/** Reads single frames, for small pictures of the cuts. */
export const reader = signal<Recording | null>(null)

let wanted: number | null = null

/** Why the picture has stopped for good. The clock would go on, and cuts would be wrong. */
export const lost = signal<'file' | 'player' | null>(null)
let source: Blob | null = null

/** `player`: the file is fine, but the browser's own player doesn't take its kind of file. */
export type Reason = CantOpenReason | 'player'

/** The browser can't show this file. */
export class CantPlay extends Error {
  readonly reason: Reason
  constructor(reason: Reason) {
    super(reason)
    this.reason = reason
  }
}

/** Some files start the player's clock elsewhere. This is what it adds to our times. */
let offset = 0
/** False if the recording has sound that only the command line can hear. */
export const audible = signal(true)

/** True if the recording is HDR. */
export const hdr = signal(false)

export type Facts = {
  duration: number; width: number; height: number; fps: [number, number]; hasAudio: boolean
  timescale: number
}

/** 59.94 is really 60000/1001: small errors would add up over a long recording. */
export function toRate(fps: number): [number, number] {
  if (!(fps > 0) || !Number.isFinite(fps)) return [30, 1]
  if (Math.abs(fps - Math.round(fps)) < 0.005) return [Math.round(fps), 1]
  const broadcast = Math.round(fps * 1.001)
  if (Math.abs(fps - broadcast / 1.001) < 0.005) return [broadcast * 1000, 1001]
  return [Math.round(fps * 1000), 1000]
}

function ready(file: Blob, on: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const listening = new AbortController()
    const options = { signal: listening.signal }
    const fail = () => { listening.abort(); reject(new CantPlay('player')) }
    on.src = URL.createObjectURL(file)
    on.addEventListener('error', fail, options)
    on.addEventListener('loadeddata', () => {
      // If only the sound can be played, there is no picture size.
      if (!on.videoWidth) return fail()
      listening.abort()
      resolve()
    }, options)
  })
}

/** Counts openings, so that one that was given up can't come back later. */
let loads = 0

async function openFile(file: Blob): Promise<Recording> {
  const { CantOpen, Recording } = await import('../media/source.ts')
  return Recording.open(file).catch((error: unknown) => {
    console.warn(error)
    throw error instanceof CantOpen ? new CantPlay(error.reason) : error
  })
}

function factsOf(opened: Recording): Facts {
  const { width, height, hasAudio, timescale } = opened
  return { duration: floorToMillisecond(opened.duration), width, height, fps: toRate(opened.fps),
    hasAudio, timescale }
}

/** What a file says about itself, without showing it. Throws CantPlay. */
export async function inspect(file: Blob): Promise<Facts> {
  const opened = await openFile(file)
  const facts = factsOf(opened)
  opened.close()
  return facts
}

/** Makes sure that a file could be shown, and leaves the one on screen alone. Throws CantPlay. */
export async function check(file: Blob): Promise<void> {
  await inspect(file)
  const trial = document.createElement('video')
  trial.muted = true
  try {
    await ready(file, trial)
  } finally {
    URL.revokeObjectURL(trial.src)
    trial.removeAttribute('src')
    trial.load()
  }
}

/** Shows a file. Throws CantPlay. Length and frame rate come from the file, not the player. */
export async function load(file: Blob): Promise<Facts> {
  unload()
  const mine = ++loads
  const opened = await openFile(file)
  try {
    if (mine === loads) await ready(file, video)
    if (mine !== loads) throw new Error('This file is no longer wanted.')
  } catch (error) {
    opened.close()
    throw error
  }
  const facts = factsOf(opened)
  const { width, height, hasAudio } = facts
  offset = opened.playerOffset
  audible.value = !hasAudio || opened.canPlaySound
  hdr.value = opened.isHdr
  reader.value = opened
  source = file
  shape.value = { width, height, rate: facts.fps }
  duration.value = facts.duration
  showFrame(0)
  return facts
}

export function unload(): void {
  loads++
  video.pause()
  playing.value = false
  wanted = null
  goal = null
  source = null
  lost.value = null
  clearTimeout(watching)
  uncover()
  // Whoever uses it hears about it before it is closed.
  const old = reader.value
  reader.value = null
  old?.close()
  shape.value = null
  if (!video.src) return
  URL.revokeObjectURL(video.src)
  video.removeAttribute('src')
  video.load()
}

const rate = (): Rate => shape.value?.rate ?? [30, 1]
const startOf = (frame: number) => floorToMillisecond(frameTime(frame, rate()))

/** The last frame there is to show. */
function lastFrame(): number {
  return Math.max(0, frameAt(duration.value - 0.002, rate()))
}

/** Where a cut ends if it ends now. On the last frame, that is the end of the recording. */
export function endHere(at = time.value): number {
  return frameAt(at, rate()) >= lastFrame() ? duration.value : at
}

/** Where the frame that is shown at a time begins. */
export const frameStart = (at: number) => startOf(frameAt(at, rate()))

/** The middle of a frame, by the player's clock: files store its start a little early or late. */
function middleOf(frame: number): number {
  const [count, seconds] = rate()
  return (frame + 0.5) * seconds / count + offset
}

/** Where the last jump was meant to go, and how often it was started over. */
let goal: { frame: number; again: number } | null = null

/** A player starts a jump over whenever it gets a new place, so only the newest waits. */
function jump(frame: number): void {
  if (video.seeking) { wanted = frame; return }
  wanted = null
  goal = { frame, again: 0 }
  jumped = performance.now()
  video.currentTime = middleOf(frame)
  watch()
}

/** True if the picture has been behind the clock for so long that people would mark blindly. */
export const behind = () => video.seeking && performance.now() - jumped > 1000
let jumped = 0

const TOO_LONG = 3000
let watching: ReturnType<typeof setTimeout> | undefined
/** If the player waits for the file for long, finds out whether the file is still there. */
function watch(): void {
  clearTimeout(watching)
  watching = setTimeout(() => {
    void checkFile()
    watch()
  }, TOO_LONG)
}
/** Finds out whether the file is still there, if others could not read it. */
export const lookForFile = () => void checkFile()
async function checkFile(broken = false): Promise<void> {
  const file = source
  if (!file || lost.value) return
  const there = await canRead(file)
  if (file !== source || (there && !broken)) return
  clearTimeout(watching)
  video.pause()
  lost.value = there ? 'player' : 'file'
}
video.addEventListener('waiting', watch)
for (const name of ['seeked', 'playing', 'pause'])
  video.addEventListener(name, () => { if (!video.seeking) clearTimeout(watching) })
video.addEventListener('error', () => void checkFile(true))

video.addEventListener('seeked', () => {
  if (wanted !== null) jump(wanted)
  else if (shape.value) arrive()
})

/**
 * Chrome's player doesn't always get where it was sent. In some MP4 files the first jumps stop
 * early, and trying again helps. If the sound starts after the picture, it can't show what comes
 * before the sound at all, so that picture comes from our own reader.
 */
function arrive(): void {
  if (!goal) return
  const [count, seconds] = rate()
  const missed = (video.currentTime - middleOf(goal.frame)) * count / seconds
  if (missed < -0.5 && goal.again < 3) {
    goal.again++
    video.currentTime = middleOf(goal.frame)
  } else if (Math.abs(missed) > 0.5 && video.paused) void cover(goal.frame)
  else uncover()
}

/** Counts pictures, so that a slow one can't cover a newer one. */
let covers = 0
async function cover(frame: number): Promise<void> {
  const mine = ++covers
  try {
    using picture = await reader.value?.frame(frame)
    if (!picture || mine !== covers) return
    still.width = picture.displayWidth
    still.height = picture.displayHeight
    picture.draw(still.getContext('2d')!, 0, 0)
    still.hidden = false
  } catch (error) {
    console.warn(error)
    void checkFile()
  }
}
function uncover(): void {
  covers++
  still.hidden = true
}

function showFrame(frame: number): void {
  const shown = Math.min(Math.max(0, frame), lastFrame())
  time.value = startOf(shown)
  jump(shown)
}

/** Goes to the frame on screen at a time. If it is playing, it goes on from there. */
export function seek(to: number): void {
  if (shape.value) showFrame(frameAt(to, rate()))
}

/** Goes to the first frame of a cut that starts at this time. */
export function seekToCut(start: number): void {
  if (shape.value) showFrame(firstFrameFrom(start, rate()))
}

export function step(frames: number): void {
  if (!shape.value) return
  pause()
  showFrame(frameAt(time.value, rate()) + frames)
}

export function pause(): void {
  if (!video.paused) video.pause()
}

export function togglePlay(): void {
  if (!shape.value) return
  if (video.paused) void video.play().catch(() => { playing.value = false })
  else video.pause()
}

function follow(at: number): void {
  if (video.seeking || wanted !== null) return
  time.value = startOf(Math.min(frameAt(at, rate()), lastFrame()))
}

// Each frame says its own time when it reaches the screen, which is what a person reacts to.
function onFrame(_now: number, frame: { mediaTime: number }): void {
  if (!video.paused) follow(frame.mediaTime - offset)
  video.requestVideoFrameCallback(onFrame)
}
video.requestVideoFrameCallback(onFrame)

video.addEventListener('play', () => {
  playing.value = true
  uncover()
})
video.addEventListener('pause', () => {
  playing.value = false
  // Shows exactly the frame that the clock says, whatever the player stopped on.
  if (shape.value && !video.seeking) showFrame(frameAt(time.value, rate()))
})
