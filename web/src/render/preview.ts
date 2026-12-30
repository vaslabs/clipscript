/**
 * Plays a clip as it will be saved, on a canvas and an AudioContext.
 *
 * The sound is the clock. A picture that isn't ready in time is left out, and the sound goes on.
 */
import type { Recording } from '../media/source.ts'
import type { Id } from '../model/project.ts'
import { DrawingLost, NotReady, Painter, type Problem } from './draw.ts'
import { endOfPart, LATE, Reel, type Shot } from './pictures.ts'
import type { PlannedFrame, RenderPlan, Step } from './plan.ts'
import { type ClipSound, Pieces, prepareSound, SAMPLE_RATE, type Stereo, stereoOf } from './sound.ts'
import { Voice } from './voice.ts'

export type PreviewRecording =
  Pick<Recording, 'heldFrames' | 'sound' | 'hasAudio' | 'canPlaySound'>

/** By their ids in the project. All of it stays the caller's, to close after the preview. */
export type PreviewFiles = {
  recordings: ReadonlyMap<Id, PreviewRecording>
  /** The files themselves, because they have to be read again if the graphics process stops. */
  logos: ReadonlyMap<Id, Blob>
  /** What `openMusic` returns. */
  music: ReadonlyMap<Id, (start: number, end: number) => Promise<Stereo>>
}

export type PreviewProblem = Problem
  /** Its pictures can't be read: it isn't open, or the file was moved, changed or is damaged. */
  | { type: 'recording'; mediaId: Id }
  /** The sound of this recording or music file can't be played. There is silence instead. */
  | { type: 'sound'; mediaId: Id }

export type PreviewState = {
  /**
   * The finished frame it is at, counted from 0, and when it starts in the clip. After a jump it
   * is the one that was asked for, and its picture follows.
   */
  frame: number
  time: number
  /** From `play()` on. */
  playing: boolean
  /** Whether it is to play, but the first picture or sound isn't ready. That takes 0.1 s or so. */
  preparing: boolean
  /** Whether it leaves out pictures because this computer is too busy. */
  skipping: boolean
  /** Whether the clip has noise removal, which is only heard in videos made elsewhere. */
  skipsDenoise: boolean
  problems: readonly PreviewProblem[]
}

export type PreviewOptions = {
  /** Give it a size with CSS, and `object-fit: contain`. How many pixels it has is set here. */
  canvas: HTMLCanvasElement
  /** Made with `sampleRate: SAMPLE_RATE`. */
  audio: AudioContext
  /** The name that `loadCaptionFont` returned. */
  font: string
  onChange(state: PreviewState): void
  /** Where the sound goes, if not straight to the speakers. */
  output?: AudioNode
}

/** More would cost time and hardly be seen. */
const LONGEST_SIDE = 960
/** A picture is seen about this much later than it is drawn. */
const UNTIL_SEEN = 0.012
/** A usual screen shows a picture this often, so more of them can't be asked for. */
const REFRESH = 1000 / 60
/** It says so if fewer than this share of the pictures were shown, over this many seconds. */
const ENOUGH = 0.8
const JUDGED_OVER = 1000
const SETTLED = 200
const RETRY = 150
const MOST_RETRIES = 4
/** Milliseconds that a file may take to answer. A busy disk may need one or two seconds. */
const PATIENCE = 5000
/** Pictures kept for stepping back, and read at once for it. */
const RECENT = 8
/** During quick edits, a new place in the file is looked up at most this often. */
const REOPEN = 60
/** After so many milliseconds without the picture, a jump elsewhere doesn't wait for it. */
const IMPATIENT = 1500
/** Cuts that begin this many seconds after the start of playing have to be ready by then. */
const HEAD_START = 0.3

/** Every recording that is seen. */
export function recordingsIn(plan: RenderPlan): Set<Id> {
  const found = new Set<Id>()
  for (let n = 0; n < plan.frameCount; n = endOfPart(plan, n)) found.add(plan.frameAt(n).mediaId)
  return found
}

/** Every recording and music file that would be heard. */
function soundsIn({ sound }: RenderPlan): Set<Id> {
  const music = [...sound.parts.flatMap(({ changes }) => changes), ...sound.changes]
    .flatMap((change) => change.type === 'music' ? [change.mediaId] : [])
  return new Set([...sound.parts.flatMap(({ mediaId }) => mediaId ?? []), ...music])
}

const rateOf = ({ fps }: RenderPlan) => fps[0] / fps[1]

export class Preview {
  readonly #canvas: HTMLCanvasElement
  readonly #context: CanvasRenderingContext2D
  readonly #audio: AudioContext
  readonly #font: string
  readonly #onChange: (state: PreviewState) => void
  readonly #voice: Voice
  readonly #resizing: ResizeObserver
  readonly #listening = new AbortController()
  #closed = false

  #plan: RenderPlan | null = null
  #files: PreviewFiles = { recordings: new Map(), logos: new Map(), music: new Map() }
  #painter: Painter | null = null
  readonly #images = new Map<Id, ImageBitmap>()
  /** Counts how often the logos were asked for, so that old ones can't come back. */
  #imageLoads = 0
  #loadingImages = false
  #sound: ClipSound | null = null
  #soundKey = ''
  #pieces = new Pieces()
  /** Files whose sound didn't come in time. Asking each time again would hold up everything. */
  readonly #silent = new Set<Id>()

  #reel: Reel | null = null
  /** What is on the canvas, or was before an edit. */
  #shown: Shot | null = null
  /** Those before it, because people also step back. Going back in a file is slow. */
  readonly #recent: Shot[] = []
  #openedAt = 0
  #frame = 0
  /** The frame that was drawn last. During a drag, that is one on the way. */
  #drawn = 0
  /**
   * The frame whose picture is being looked up. A jump to another waits until this one is shown,
   * so that during a long drag there is always something to see.
   */
  #goal: number | null = null
  #back = false
  #atRest: Id | 'all' | null = null
  #playing = false
  /** Playing has really begun, so the sound is the clock. Before, the first picture is awaited. */
  #running = false
  /** The sound for the frame it is at was asked for. */
  #starting = false
  #animation = 0
  /** Waiting for what stopped to come back. */
  #resting = false
  #retries = 0
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()

  #skipping = false
  #judged = { since: 0, wanted: 0, shown: 0 }
  #ticked = { at: 0, frame: 0 }

  #planProblems: Problem[] = []
  readonly #fileProblems = new Map<string, PreviewProblem>()
  /** The recordings that the clip shows, and all files that are heard. */
  #used = { recording: new Set<Id>(), sound: new Set<Id>() }

  constructor({ canvas, audio, font, onChange, output = audio.destination }: PreviewOptions) {
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error("this browser can't draw the preview")
    this.#canvas = canvas
    this.#context = context
    this.#audio = audio
    this.#font = font
    this.#onChange = onChange
    this.#voice = new Voice(audio, output)
    this.#resizing = new ResizeObserver(() => this.#resize())
    this.#resizing.observe(canvas)
    const { signal } = this.#listening
    canvas.addEventListener('contextlost', () => this.#startOver(), { signal })
    canvas.addEventListener('contextrestored', () => this.#startOver(), { signal })
  }

  get state(): PreviewState {
    const frame = this.#frame
    return {
      frame, time: this.#plan ? frame / rateOf(this.#plan) : 0, playing: this.#playing,
      preparing: this.#playing && !this.#running,
      skipping: this.#skipping, skipsDenoise: this.#sound?.skipsDenoise ?? false,
      problems: [...this.#planProblems, ...[...this.#fileProblems.values()].filter(this.#matters)],
    }
  }

  /** False if an edit took out the file that was the problem. */
  readonly #matters = (problem: PreviewProblem): boolean =>
    problem.type !== 'recording' && problem.type !== 'sound' || this.#used[problem.type].has(problem.mediaId)

  #changed(): void {
    if (!this.#closed) this.#onChange(this.state)
  }

  #after(name: string, delay: number, action: () => void): void {
    clearTimeout(this.#timers.get(name))
    this.#timers.set(name, setTimeout(action, delay))
  }

  // What to show

  /**
   * Shows this clip. Call it again after every edit: it stays where it is, and goes on playing.
   * If only effects on the picture changed, the canvas shows them when this returns. If the clip
   * became shorter than where it was, it goes to its last frame.
   *
   * If the edit moved what was shown to another place in the clip, `frame` is where it is now.
   * Work it out from `state.frame` just before. While playing, the sound goes on without a gap.
   */
  show(plan: RenderPlan, files: PreviewFiles, frame?: number): void {
    if (this.#closed) return
    const [oldPlan, oldFiles] = [this.#plan, this.#files]
    const at = oldPlan ? this.#frame / rateOf(oldPlan) : 0
    this.#plan = plan
    this.#files = files
    this.#frame = frame === undefined ? this.#frameAt(at)
      : Math.min(plan.frameCount - 1, Math.max(0, Math.round(frame)))
    const later = frame === undefined ? 0 : this.#frame / rateOf(plan) - at
    const moved = Math.abs(later) > 1e-6
    this.#used = { recording: recordingsIn(plan), sound: soundsIn(plan) }

    const other = (id: Id) => oldFiles.recordings.get(id) !== files.recordings.get(id)
    const pictures = !oldPlan || [...oldFiles.recordings.keys(), ...files.recordings.keys()].some(other)
    if (pictures && [this.#shown, ...this.#recent].some((shot) => shot && other(shot.mediaId))) this.#forget()
    this.#painter?.close()
    this.#painter = this.#newPainter()
    if (differ(oldFiles.logos, files.logos)) void this.#loadImages()

    const sounds = pictures || differ(oldFiles.music, files.music)
    if (sounds) this.#pieces = new Pieces()
    if (sounds) {
      this.#fileProblems.clear()
      this.#silent.clear()
    }
    this.#replaceSound(sounds || moved, later)
    if (pictures || moved || !sameSources(oldPlan, plan, this.#frame)) this.#dropReel()

    this.#resize()
    if (!this.#running) this.#want(this.#frame)
    else this.#redraw()
    this.#findProblems()
    this.#changed()
  }

  #newPainter(): Painter {
    const plan = this.#plan!
    return new Painter({ ...plan, frameAt: (n) => this.#rested(plan.frameAt(n)) },
      { font: this.#font, images: this.#images })
  }

  /** While paused, texts that are to be at rest are shown without their animation. */
  #rested(frame: PlannedFrame): PlannedFrame {
    if (this.#playing || this.#atRest === null) return frame
    const steps = frame.steps.map((step): Step =>
      step.type === 'text' && (this.#atRest === 'all' || step.id === this.#atRest)
        ? { ...step, animation: 'none' } : step)
    return { ...frame, steps }
  }

  /**
   * While paused, shows the text with this effect id as it is after its entrance, or all texts.
   * A text that was just added at this moment would hardly be seen. It never changes what is
   * played, and holds until it is called again.
   */
  showAtRest(text: Id | 'all' | null): void {
    if (this.#closed || text === this.#atRest) return
    this.#atRest = text
    if (!this.#playing) this.#redraw()
  }

  /** What is heard now is `later` seconds further on in the clip than before. */
  #replaceSound(always: boolean, later = 0): void {
    const plan = this.#plan!
    const key = JSON.stringify([plan.sound, plan.duration])
    if (!always && key === this.#soundKey) return
    this.#soundKey = key
    this.#sound = prepareSound(plan, (id, start, end) => this.#readSound(id, start, end), this.#pieces)
    if (this.#running) void this.#voice.replace(this.#sound, later)
  }

  async #readSound(mediaId: Id, start: number, end: number): Promise<Stereo> {
    const { recordings, music } = this.#files
    const recording = recordings.get(mediaId)
    const track = music.get(mediaId)
    try {
      if (this.#silent.has(mediaId)) throw new NoAnswer()
      if (recording && (recording.canPlaySound || !recording.hasAudio))
        return stereoOf(await inTime(recording.sound(start, end)))
      if (track) return await inTime(track(start, end))
    } catch (error) {
      console.warn(error)
      if (error instanceof NoAnswer && recording === this.#files.recordings.get(mediaId)
        && track === this.#files.music.get(mediaId)) this.#silent.add(mediaId)
    }
    // Only if it is still about the same file.
    if (recording === this.#files.recordings.get(mediaId)) this.#blame({ type: 'sound', mediaId })
    const length = Math.round(end * SAMPLE_RATE) - Math.round(start * SAMPLE_RATE)
    return { left: new Float32Array(length), right: new Float32Array(length) }
  }

  #blame(problem: PreviewProblem): void {
    this.#fileProblems.set(keyOf(problem), problem)
    this.#changed()
  }

  #closeImages(): void {
    for (const image of this.#images.values()) image.close()
    this.#images.clear()
  }

  /** Reads the logos from their files. Until then, frames with logos wait. */
  async #loadImages(): Promise<void> {
    const load = ++this.#imageLoads
    this.#loadingImages = true
    this.#closeImages()
    await Promise.all(Array.from(this.#files.logos, async ([id, file]) => {
      const image = await createImageBitmap(file).catch(() => null)
      if (!image) return
      if (this.#closed || load !== this.#imageLoads) image.close()
      else this.#images.set(id, image)
    }))
    if (this.#closed || load !== this.#imageLoads) return
    this.#loadingImages = false
    if (!this.#running) this.#want(this.#frame)
    else this.#redraw()
    this.#findProblems()
  }

  /** Looks at the whole clip, once edits have stopped for a moment. */
  #findProblems(): void {
    this.#after('problems', SETTLED, () => {
      const { recordings, music } = this.#files
      for (const mediaId of this.#used.sound) {
        const recording = recordings.get(mediaId)
        if (recording ? recording.hasAudio && !recording.canPlaySound : !music.has(mediaId))
          this.#blame({ type: 'sound', mediaId })
      }
      for (const mediaId of this.#used.recording) {
        if (!recordings.has(mediaId)) this.#blame({ type: 'recording', mediaId })
      }
      if (!this.#loadingImages) this.#setPlanProblems(this.#painter!.problems())
    })
  }

  #setPlanProblems(problems: Problem[]): void {
    if (JSON.stringify(problems) === JSON.stringify(this.#planProblems)) return
    this.#planProblems = problems
    this.#changed()
  }

  #resize(): void {
    const plan = this.#plan
    if (!plan || this.#closed) return
    const { clientWidth, clientHeight } = this.#canvas
    // Before it is on the page there is no size to go by.
    const shown = clientWidth && clientHeight
      ? Math.min(clientWidth / plan.width, clientHeight / plan.height) * devicePixelRatio : 1
    const scale = Math.min(1, shown, LONGEST_SIDE / Math.max(plan.width, plan.height))
    const [width, height] = [plan.width, plan.height].map((side) => Math.max(2, Math.round(side * scale)))
    if (this.#canvas.width === width && this.#canvas.height === height) return
    // This empties it.
    this.#canvas.width = width!
    this.#canvas.height = height!
    this.#redraw()
  }

  // Drawing

  #frameAt(time: number): number {
    const plan = this.#plan!
    return Math.min(plan.frameCount - 1, Math.max(0, Math.floor(time * rateOf(plan) + 1e-4)))
  }

  /** The shot to draw from now on. While playing, the one before is of no more use. */
  #keep(shot: Shot): void {
    if (this.#shown && this.#running) this.#shown.picture.close()
    else if (this.#shown) this.#remember(this.#shown)
    this.#shown = shot
  }

  readonly #remember = (shot: Shot): void => {
    this.#recent.push(shot)
    if (this.#recent.length > RECENT) this.#recent.shift()!.picture.close()
  }

  #forget(): void {
    this.#shown?.picture.close()
    this.#shown = null
    for (const { picture } of this.#recent.splice(0)) picture.close()
  }

  /** Goes back to a picture that was kept, if there is one for this frame. */
  #recall(n: number): boolean {
    if (this.#covers(n)) return true
    const { mediaId, sourceFrame } = this.#plan!.frameAt(n)
    const found = this.#recent.findIndex((shot) => shot.mediaId === mediaId && shot.sourceFrame === sourceFrame)
    if (found < 0) return false
    this.#keep(this.#recent.splice(found, 1)[0]!)
    return true
  }

  /** Whether the picture that is kept is the right one for a frame, also after an edit. */
  #covers(n: number): boolean {
    const { mediaId, sourceFrame } = this.#plan!.frameAt(n)
    return this.#shown?.mediaId === mediaId && this.#shown.sourceFrame === sourceFrame
  }

  /** Draws the frame it is at again, or the one that is on the canvas until that is here. */
  #redraw(): void {
    if (!this.#plan || !this.#shown) return
    const n = [this.#frame, this.#drawn].find((one) => one < this.#plan!.frameCount && this.#covers(one))
    if (n !== undefined) this.#draw(n)
  }

  /**
   * False if it has to be drawn again later. If something is missing for good, the picture before
   * it stays, and playing goes on.
   */
  #draw(n: number): boolean {
    try {
      this.#painter!.draw(this.#context, n, this.#shown!.picture)
      this.#drawn = n
      return true
    } catch (error) {
      if (error instanceof DrawingLost) this.#startOver()
      else if (error instanceof NotReady) {
        // The logos may only be on their way.
        if (this.#loadingImages || this.#resting) return false
        const known = this.#planProblems.map(keyOf)
        this.#setPlanProblems([...this.#planProblems,
          ...error.problems.filter((problem) => !known.includes(keyOf(problem)))])
        return true
      } else throw error
      return false
    }
  }

  /** The graphics process stopped: makes everything again that was kept there. */
  #startOver(): void {
    if (this.#closed || !this.#plan) return
    this.#forget()
    this.#dropReel()
    this.#painter?.close()
    this.#closeImages()
    this.#painter = this.#newPainter()
    this.#rest(() => { void this.#loadImages() })
  }

  /** Reads pictures again after a moment, because what stopped needs time to come back. */
  #rest(first?: () => void): void {
    this.#resting = true
    this.#after('rest', RETRY, () => {
      this.#resting = false
      first?.()
      if (!this.#running) this.#want(this.#frame)
    })
  }

  #dropReel(): void {
    this.#reel?.close()
    this.#reel = null
    this.#goal = null
  }

  #newReel(from: number): void {
    this.#dropReel()
    this.#judgeFrom(SETTLED)
    const reel: Reel = new Reel({
      plan: this.#plan!, sources: this.#files.recordings,
      due: () => this.#running ? this.#dueNow() : null,
      answered: () => this.#waitAgain(),
      arrived: () => {
        this.#reach()
        this.#begin()
      },
      failed: (mediaId, error) => { if (reel === this.#reel) this.#failed(mediaId, error) },
    }, from)
    this.#reel = reel
    this.#waitAgain()
  }

  /** From now on, a file has this long to answer. */
  #waitAgain(): void {
    this.#after('answer', PATIENCE, () => {
      const mediaId = this.#awaited()
      if (mediaId !== null) {
        console.warn(`no answer from recording ${mediaId}`)
        if (this.#playing) this.#halt()
        // Looking for a picture in a damaged file can keep the page busy, again and again.
        this.#dropReel()
        this.#blame({ type: 'recording', mediaId })
      } else if (this.#playing) this.#waitAgain()
    })
  }

  /** The recording whose picture is missing at this moment, or null. */
  #awaited(): Id | null {
    const plan = this.#plan!
    if (this.#resting) return null
    if (this.#goal !== null) return plan.frameAt(this.#goal).mediaId
    if (!this.#playing || this.#starting) return null
    if (!this.#running) return this.#reel?.awaited(this.#frame + 1, this.#frame + HEAD_START * rateOf(plan)) ?? null
    // A page in the background doesn't take any pictures.
    if (performance.now() - this.#ticked.at > JUDGED_OVER / 2) return null
    const n = this.#dueNow()
    return this.#covers(n) ? null : plan.frameAt(n).mediaId
  }

  /** A picture was really read, so what went wrong before is over. */
  #came({ mediaId }: Shot): void {
    this.#retries = 0
    if (this.#fileProblems.delete(keyOf({ type: 'recording', mediaId }))) this.#changed()
  }

  #failed(mediaId: Id, error: unknown): void {
    console.warn(error)
    this.#dropReel()
    // Not a problem yet: decoders also stop with the graphics process.
    if (this.#files.recordings.has(mediaId) && this.#retries++ < MOST_RETRIES) {
      this.#rest()
      return
    }
    this.#halt()
    this.#blame({ type: 'recording', mediaId })
  }

  /**
   * Shows this frame as soon as its picture is here, however long that takes. If it is to play,
   * that is where the sound starts then. Any sound that was to start before is given up.
   */
  #want(n: number, back = false): void {
    this.#voice.stop()
    this.#starting = false
    this.#frame = n
    this.#back = back
    // What is slow to come may never come, and isn't wanted any more.
    if (this.#goal !== null && performance.now() - this.#openedAt > IMPATIENT && !this.#reel?.has(n)) this.#dropReel()
    if (this.#goal === null || this.#recall(n)) this.#aim()
  }

  /** Looks for the picture of the frame that was asked for last. */
  #aim(): void {
    const n = this.#frame
    clearTimeout(this.#timers.get('open'))
    this.#goal = null
    if (this.#recall(n)) {
      this.#arrive(n)
      return
    }
    if (this.#reel?.has(n)) {
      this.#goal = n
      this.#waitAgain()
      this.#reach()
      return
    }
    if (this.#resting) return
    this.#dropReel()
    // Of several jumps at once, only the last is worth looking up.
    this.#after('open', Math.max(0, this.#openedAt + REOPEN - performance.now()), () => {
      const goal = this.#frame
      this.#openedAt = performance.now()
      this.#newReel(this.#back ? this.#before(goal) : goal)
      this.#goal = goal
    })
  }

  /** A few frames before this one, in the same cut. */
  #before(n: number): number {
    const plan = this.#plan!
    const { part } = plan.frameAt(n)
    let first = n
    while (first > 0 && n - first < RECENT - 1 && plan.frameAt(first - 1).part === part) first--
    return first
  }

  /** Shows the picture that was looked for, if it has come, and goes on to the next. */
  #reach(): void {
    const goal = this.#goal
    if (goal === null) return
    const shot = this.#reel?.take(goal, this.#remember)
    if (!shot) return
    if (goal >= shot.until) {
      this.#remember(shot)
      return
    }
    this.#keep(shot)
    this.#goal = null
    // Nothing was given up, so the next may be looked up at once.
    this.#openedAt = 0
    this.#came(shot)
    this.#arrive(goal)
  }

  #arrive(n: number): void {
    const drawn = this.#draw(n)
    if (n !== this.#frame) this.#aim()
    else if (drawn) this.#begin()
  }

  /**
   * Starts the sound, if it is to play and the pictures after this one are here as well. This one
   * may be one that was kept, and then the reader is still somewhere else.
   */
  #begin(): void {
    const n = this.#frame
    if (!this.#playing || this.#running || this.#starting || this.#resting) return
    if (this.#goal !== null || !this.#covers(n)) return
    const plan = this.#plan!
    let next = n + 1
    while (next < plan.frameCount && this.#covers(next)) next++
    if (next < plan.frameCount) {
      // This also opens the cuts that come soon.
      this.#reel?.take(n)
      if (!this.#reel?.has(next)) {
        this.#newReel(next)
        this.#reel!.take(n)
      }
      if (!this.#reel!.ready(next, n + HEAD_START * rateOf(plan))) return
    }
    this.#starting = true
    void this.#startSound()
  }

  // Playing

  /** Call it during a click or a key press, or the browser may not allow any sound. */
  play(): void {
    if (this.#playing || !this.#plan || this.#closed) return
    // Without that, it goes on as soon as the browser allows it.
    this.#audio.resume().catch((error: unknown) => console.warn(error))
    this.#playing = true
    this.#retries = 0
    if (this.#silent.size) {
      // They may answer by now.
      for (const mediaId of this.#silent) this.#fileProblems.delete(keyOf({ type: 'sound', mediaId }))
      this.#silent.clear()
      this.#pieces = new Pieces()
      this.#replaceSound(true)
    }
    this.#want(this.#frame >= this.#plan.frameCount - 1 ? 0 : this.#frame)
    this.#changed()
  }

  pause(): void {
    if (!this.#playing) return
    this.#halt()
    this.#want(this.#frame)
    this.#changed()
  }

  /** Goes to a finished frame. If it is playing, it goes on from there. */
  seek(frame: number): void {
    // Slowly dragged back, it will need those just before as well.
    this.#go(frame, frame < this.#drawn && frame > this.#drawn - 2 * RECENT)
  }

  #go(frame: number, back = false): void {
    const plan = this.#plan
    if (!plan || this.#closed) return
    this.#running = false
    cancelAnimationFrame(this.#animation)
    this.#retries = 0
    this.#want(Math.min(plan.frameCount - 1, Math.max(0, Math.round(frame))), back)
    this.#changed()
  }

  /** Goes to the frame that is shown at a time of the clip, in seconds. */
  seekTo(time: number): void {
    if (this.#plan) this.seek(this.#frameAt(time))
  }

  /** Stops, and goes this many frames on, or back if it is negative. */
  step(frames: number): void {
    this.pause()
    this.#go(this.#frame + frames, frames < 0)
  }

  async #startSound(): Promise<void> {
    try {
      const started = await this.#voice.start(this.#sound!, this.#frame / rateOf(this.#plan!))
      if (!started || this.#closed) return
      this.#starting = false
    } catch (error) {
      console.warn(error)
      this.#halt()
      this.#changed()
      return
    }
    this.#running = true
    this.#changed()
    for (const { picture } of this.#recent.splice(0)) picture.close()
    this.#judgeFrom(0)
    cancelAnimationFrame(this.#animation)
    this.#animation = requestAnimationFrame(this.#tick)
  }

  #halt(): void {
    this.#playing = false
    this.#running = false
    this.#starting = false
    this.#skipping = false
    this.#voice.stop()
    cancelAnimationFrame(this.#animation)
  }

  /** The frame that belongs to what is heard when it reaches the screen. */
  #dueNow(): number {
    return this.#frameAt((this.#voice.now() ?? 0) + UNTIL_SEEN)
  }

  readonly #tick = (): void => {
    const plan = this.#plan!
    if ((this.#voice.now() ?? 0) >= plan.duration - 1e-6) {
      this.#halt()
      this.#want(plan.frameCount - 1)
      this.#changed()
      return
    }
    this.#animation = requestAnimationFrame(this.#tick)
    // Back from the background, where nothing was read.
    if (performance.now() - this.#ticked.at > JUDGED_OVER / 2 && this.#ticked.frame >= 0) this.#waitAgain()
    const n = this.#dueNow()
    if (n === this.#ticked.frame && this.#covers(n)) return
    this.#frame = n
    this.#judge(n, this.#showDue(n))
    this.#changed()
  }

  /** Draws this frame, or one just before it. False if there is none, and the last one stays. */
  #showDue(n: number): boolean {
    if (this.#resting) return true
    const plan = this.#plan!
    if (!this.#reel) this.#newReel(Math.min(plan.frameCount - 1, n + Math.ceil(0.1 * rateOf(plan))))
    const shot = this.#reel!.take(n)
    if (shot) {
      this.#keep(shot)
      this.#came(shot)
    }
    if (this.#covers(n)) {
      this.#draw(n)
      return true
    }
    if (!shot) return false
    const last = Math.min(n, shot.until - 1)
    // An edit changed something further on, which wasn't compared.
    if (!this.#covers(last)) this.#dropReel()
    else if (n - last <= Math.round(LATE * rateOf(plan))) {
      this.#draw(last)
      return true
    }
    return false
  }

  /** Starts to count again, after so many milliseconds. */
  #judgeFrom(delay: number): void {
    this.#judged = { since: performance.now() + delay, wanted: 0, shown: 0 }
    this.#ticked = { at: performance.now(), frame: -1 }
  }

  /** Works out whether pictures are being skipped. */
  #judge(n: number, shown: boolean): void {
    const now = performance.now()
    const { at, frame } = this.#ticked
    this.#ticked = { at: now, frame: n }
    const judged = this.#judged
    // A page in the background draws nothing at all.
    if (frame < 0 || now < judged.since || now - at > JUDGED_OVER / 2) return
    judged.wanted += Math.min(n - frame, Math.max(1, Math.round((now - at) / REFRESH)))
    if (shown) judged.shown++
    if (now - judged.since < JUDGED_OVER) return
    this.#skipping = judged.shown < ENOUGH * judged.wanted
    this.#judged = { since: now, wanted: 0, shown: 0 }
  }

  /** Gives back everything it made. The canvas keeps its last picture. */
  close(): void {
    if (this.#closed) return
    this.#halt()
    this.#closed = true
    this.#listening.abort()
    this.#resizing.disconnect()
    for (const timer of this.#timers.values()) clearTimeout(timer)
    this.#dropReel()
    this.#forget()
    this.#painter?.close()
    this.#closeImages()
    this.#pieces = new Pieces()
    this.#sound = null
  }
}

class NoAnswer extends Error {
  constructor() { super('the file does not answer') }
}

/** `work`, or NoAnswer if it takes too long. */
async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new NoAnswer()), PATIENCE)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

const keyOf = (problem: PreviewProblem) => JSON.stringify(problem)

function differ<T>(one: ReadonlyMap<Id, T>, other: ReadonlyMap<Id, T>): boolean {
  return one.size !== other.size || [...one].some(([id, value]) => other.get(id) !== value)
}

/** Whether an edit left it alone which picture each frame shows, as far as is worth checking. */
function sameSources(one: RenderPlan | null, other: RenderPlan, from: number): boolean {
  if (!one || one.frameCount !== other.frameCount || rateOf(one) !== rateOf(other)) return false
  for (let n = from; n < one.frameCount; n += n < from + 300 ? 1 : 97) {
    const [before, after] = [one.frameAt(n), other.frameAt(n)]
    if (before.mediaId !== after.mediaId || before.sourceFrame !== after.sourceFrame
      || before.part !== after.part) return false
  }
  return true
}
