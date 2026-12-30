/** Reads the pictures of a clip ahead of time, for the preview. */
import type { Recording } from '../media/source.ts'
import type { Id } from '../model/project.ts'
import { pictureOf } from './draw.ts'
import type { RenderPlan } from './plan.ts'

/** Finished frames `n` up to `until`, but not `until` itself, all show this picture. */
export type Shot = {
  n: number; until: number; mediaId: Id; sourceFrame: number; picture: ImageBitmap
}
type Asked = Omit<Shot, 'picture'>
export type PictureSource = Pick<Recording, 'heldFrames'>

/** Enough to bridge a hiccup, and at 1920x1080 about 8 MB each. */
const MOST_SHOTS = 8
/** Of the cuts that come next. */
const MOST_EARLY_SHOTS = 3
/** Of all shots together, so that 4K recordings don't fill the memory. */
const MOST_BYTES = 200e6
/** A cut has to look for its beginning in the file, so it is opened this many seconds before. */
const EARLY = 1.5
const MOST_RUNS = 3
/** A picture may still be shown if its time has been over for no more than this many seconds. */
export const LATE = 0.025
/** If pictures come too late, it asks for ones this many seconds ahead of the sound, or more. */
const LEAST_LEAD = 0.1
const MOST_LEAD = 4

type Surroundings = {
  plan: RenderPlan
  sources: ReadonlyMap<Id, PictureSource>
  /** The finished frame that should be on screen while playing, or null: then none is left out. */
  due(): number | null
  /** A file answered, even if the picture came too late to be used. */
  answered(): void
  /** There is a new shot, or no more will come from one of the cuts. */
  arrived(): void
  /** Frames that are needed now can't be read. Trouble in a cut that comes later isn't told yet. */
  failed(mediaId: Id, error: unknown): void
}

/** How the runs of a reel deal with pictures that come too late. */
type Pace = {
  lead: number
  /** Only every so manieth frame is asked for, so that what is left out is spread evenly. */
  stride: number
  /** Frames before this one were asked for before the last change, and say nothing about it. */
  judgedFrom: number
  /** If all went well for so many seconds, it tries more again. It waits longer if that failed. */
  patience: number
  trying: boolean
}
const MOST_STRIDE = 12
const LEAST_PATIENCE = 0.5
const MOST_PATIENCE = 8

/** Frames of one cut, in a row. */
class Run {
  readonly start: number
  readonly end: number
  /** Why it stopped reading, if it couldn't go on. */
  broken: { mediaId: Id; error: unknown } | null = null
  readonly shots: Shot[] = []
  /** Asked for, but not here yet. */
  readonly #asked: Asked[] = []
  #next: number
  readonly #closing = new AbortController()
  #wake: (() => void) | null = null
  readonly #around: Surroundings
  readonly #pace: Pace
  /** How many shots it may keep, if one takes this many bytes. */
  readonly #most: (bytes: number) => number

  constructor(around: Surroundings, pace: Pace, from: number, most: (bytes: number) => number) {
    this.#around = around
    this.#pace = pace
    this.#most = most
    this.#next = from
    this.start = from
    this.end = endOfPart(around.plan, from)
    void this.#read(around.plan.frameAt(from).mediaId)
  }

  get #closed(): boolean {
    return this.#closing.signal.aborted
  }

  *#numbers(mediaId: Id): Generator<number, void, undefined> {
    const { plan } = this.#around
    const fps = plan.fps[0] / plan.fps[1]
    while (this.#next < this.end && !this.#closed) {
      const due = this.#around.due()
      // Behind: whatever comes before this would arrive too late.
      if (due !== null && this.#next < due) this.#next = due + Math.ceil(this.#pace.lead * fps)
      if (this.#next >= this.end) return
      const n = this.#next
      const { sourceFrame } = plan.frameAt(n)
      let until = n + 1
      while (until < this.end && plan.frameAt(until).sourceFrame === sourceFrame) until++
      this.#next = due === null ? until : Math.max(until, n + this.#pace.stride)
      this.#asked.push({ n, until, mediaId, sourceFrame })
      yield sourceFrame
    }
  }

  async #read(mediaId: Id): Promise<void> {
    const { plan, sources, due, answered, arrived } = this.#around
    const late = Math.round(LATE * plan.fps[0] / plan.fps[1])
    try {
      // Whoever opened this has to know it before anything can fail.
      await Promise.resolve()
      const source = sources.get(mediaId)
      if (!source) throw new Error('this recording is not open')
      for await (const sample of source.heldFrames(this.#numbers(mediaId), this.#closing.signal)) {
        const asked = this.#asked[0]
        const now = due()
        if (this.#closed || !asked) { sample.close(); return }
        answered()
        if (now !== null && asked.until + late <= now) {
          sample.close()
          this.#asked.shift()
          this.#late(asked.n)
          continue
        }
        if (now !== null) this.#early(asked.n)
        const picture = await pictureOf(sample)
        if (this.#closed) { picture.close(); return }
        this.#asked.shift()
        const bytes = picture.width * picture.height * 4
        this.shots.push({ ...asked, picture })
        arrived()
        while (!this.#closed && this.shots.length >= this.#most(bytes))
          await new Promise<void>((resolve) => { this.#wake = resolve })
        if (this.#closed) return
      }
    } catch (error) {
      if (this.#closed) return
      this.broken = { mediaId, error }
      arrived()
    }
  }

  #late(n: number): void {
    const pace = this.#pace
    if (n < pace.judgedFrom) return
    pace.judgedFrom = this.#next
    pace.lead = Math.min(MOST_LEAD, pace.lead * 1.5)
    pace.stride = Math.min(MOST_STRIDE, pace.stride + 1)
    if (pace.trying) pace.patience = Math.min(MOST_PATIENCE, pace.patience * 2)
    pace.trying = false
  }

  #early(n: number): void {
    const pace = this.#pace
    const { fps } = this.#around.plan
    if (pace.stride === 1 && pace.lead === LEAST_LEAD) return
    if (n < pace.judgedFrom + pace.patience * fps[0] / fps[1]) return
    // What it tried before went well.
    if (pace.trying) pace.patience = Math.max(LEAST_PATIENCE, pace.patience / 2)
    pace.judgedFrom = this.#next
    pace.lead = Math.max(LEAST_LEAD, pace.lead / 1.5)
    pace.stride = Math.ceil(pace.stride / 2)
    pace.trying = true
  }

  /** Reads on, if it was waiting for shots to be taken. */
  wake(): void {
    this.#wake?.()
    this.#wake = null
  }

  /** Whether this frame is here or comes soon. */
  has(n: number): boolean {
    const covers = (one: Asked) => one.n <= n && n < one.until
    return this.shots.some(covers) || this.#asked.some(covers)
      || (n >= this.#next && n < Math.min(this.end, this.#next + 2 * MOST_SHOTS))
  }

  close(): void {
    this.#closing.abort()
    for (const { picture } of this.shots.splice(0)) picture.close()
    this.wake()
  }
}

/** The first frame after the cut that this one belongs to. */
export function endOfPart(plan: RenderPlan, n: number): number {
  const { part } = plan.frameAt(n)
  let [inside, after] = [n, plan.frameCount]
  while (after - inside > 1) {
    const middle = Math.floor((inside + after) / 2)
    if (plan.frameAt(middle).part === part) inside = middle
    else after = middle
  }
  return after
}

/** The pictures from one frame on, over all the cuts that follow. */
export class Reel {
  readonly #around: Surroundings
  readonly #pace: Pace = { lead: LEAST_LEAD, stride: 1, judgedFrom: 0, patience: LEAST_PATIENCE, trying: false }
  #runs: Run[] = []

  constructor(around: Surroundings, from: number) {
    this.#around = around
    this.#open(from)
  }

  #open(from: number): void {
    const run: Run = new Run(this.#around, this.#pace, from, (bytes) => {
      const most = this.#runs[0] === run ? MOST_SHOTS : MOST_EARLY_SHOTS
      return Math.max(2, Math.min(most, Math.floor(MOST_BYTES / bytes / 2)))
    })
    this.#runs.push(run)
  }

  /** Whether this frame is here or comes soon, without starting again. */
  has(n: number): boolean {
    return this.#runs.some((run) => run.has(n))
  }

  /**
   * Whether playing can go on with frame `n` and beyond: its shot is here, and so is the first of
   * each cut that begins up to frame `last`. What can't be read isn't waited for.
   */
  ready(n: number, last: number): boolean {
    const has = this.#runs.some((run) => run.start <= n && n < run.end
      && (run.broken || run.shots.some((shot) => shot.n <= n && n < shot.until)))
    return has && this.#runs.every((run) =>
      run.start <= n || run.start > last || run.broken !== null || run.shots.length > 0)
  }

  /** The recording that `ready` still waits for, or null. */
  awaited(n: number, last: number): Id | null {
    if (this.ready(n, last)) return null
    const run = this.#runs.find((one) => !one.broken && !one.shots.length && one.end > n)
    return this.#around.plan.frameAt(run ? Math.max(run.start, n) : n).mediaId
  }

  /**
   * The newest shot that began at frame `n` or before it. It is the caller's to close. Null if
   * none has come since the last time. `passed` gets those before it, or they are closed.
   */
  take(n: number, passed = (shot: Shot) => shot.picture.close()): Shot | null {
    let found: Shot | null = null
    for (const run of this.#runs) {
      while (run.shots[0] && run.shots[0].n <= n) {
        if (found) passed(found)
        found = run.shots.shift()!
      }
      if (run.end <= n) run.close()
      else run.wake()
    }
    const now = this.#runs.find((run) => run.start <= n && n < run.end)
    if (now?.broken && !now.shots.length && !(found && n < found.until)) {
      const { mediaId, error } = now.broken
      // Later, because whoever is told may close this.
      queueMicrotask(() => this.#around.failed(mediaId, error))
    }
    this.#runs = this.#runs.filter((run) => run.end > n)
    this.#prepare(n)
    return found
  }

  /** Opens the cuts that come next. */
  #prepare(n: number): void {
    const { plan } = this.#around
    const fps = plan.fps[0] / plan.fps[1]
    for (;;) {
      const next = this.#runs.at(-1)?.end ?? n
      if (next >= plan.frameCount || this.#runs.length >= MOST_RUNS || next > n + EARLY * fps) return
      this.#open(next)
    }
  }

  close(): void {
    for (const run of this.#runs.splice(0)) run.close()
  }
}
