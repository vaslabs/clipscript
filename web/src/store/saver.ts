import type { Project } from '../model/project.ts'

export type SaveState = { kind: 'saved' } | { kind: 'saving' } | { kind: 'failed'; reason: string }

const DELAY = 250
const RETRY = 5000

/** Why storing failed, as the rest of a sentence. */
export function saveProblem(error: unknown): string {
  const { name, message } = error as Partial<Error>
  if (name === 'QuotaExceededError') return "this browser's storage is full"
  return `the browser reported "${message || String(error)}"`
}

/**
 * Saves soon after a change. If that fails, the newest work stays in memory and is tried again
 * until it works.
 */
export class Saver {
  readonly #save: (project: Project) => Promise<void>
  readonly #show: (state: SaveState) => void
  #waiting: Project | undefined
  #running: Promise<void> | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  #failed = false

  constructor(save: (project: Project) => Promise<void>, show: (state: SaveState) => void) {
    this.#save = save
    this.#show = show
  }

  /** True while something isn't stored yet. */
  get unsaved(): boolean { return this.#waiting !== undefined || this.#running !== undefined }

  change(project: Project): void {
    this.#waiting = project
    if (!this.#failed) this.#show({ kind: 'saving' })
    // The first change starts the clock, so changes without a pause are stored too.
    if (this.#timer === undefined || this.#failed) this.#later(DELAY)
  }

  /** Saves now. Resolves once everything is stored or an attempt has failed. */
  flush(): Promise<void> {
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#running ??= this.#run().finally(() => { this.#running = undefined })
    return this.#running
  }

  /** Gives up on what isn't stored, for work that is kept somewhere else. */
  forget(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#waiting = undefined
    this.#failed = false
  }

  /**
   * For a page that may be closing: stores the newest work without waiting for a save that is
   * still going on. The browser keeps the order.
   */
  hurry(): void {
    const project = this.#waiting
    if (project && this.#running) this.#save(project).catch(() => {})
    void this.flush()
  }

  #later(wait: number): void {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.flush(), wait)
  }

  async #run(): Promise<void> {
    while (this.#waiting) {
      const project = this.#waiting
      this.#waiting = undefined
      try {
        await this.#save(project)
        this.#failed = false
        if (!this.#waiting) this.#show({ kind: 'saved' })
      } catch (error) {
        this.#waiting ??= project
        this.#failed = true
        this.#show({ kind: 'failed', reason: saveProblem(error) })
        this.#later(RETRY)
        return
      }
    }
  }
}
