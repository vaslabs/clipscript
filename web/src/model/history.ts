import type { Project } from './project.ts'

const STEPS = 200
/** Changes to one field closer together than this are one step, such as typing a caption. */
const QUICK_MS = 1000

/** Undo and redo. Projects never change in place, so it keeps them as they are. */
export class History {
  #past: Project[] = []
  #present: Project
  #future: Project[] = []
  #field: string | undefined
  #changedAt = 0

  constructor(present: Project) { this.#present = present }

  get present(): Project { return this.#present }
  get canUndo(): boolean { return this.#past.length > 0 }
  get canRedo(): boolean { return this.#future.length > 0 }

  /** `field` names what is being changed, such as `${effectId}.words`, to join quick changes. */
  push(project: Project, field?: string, now = Date.now()): void {
    if (project === this.#present) return
    const joins = field !== undefined && field === this.#field && now - this.#changedAt < QUICK_MS
    if (!joins) {
      this.#past.push(this.#present)
      if (this.#past.length > STEPS) this.#past.shift()
    }
    this.#present = project
    this.#future = []
    this.#field = field
    this.#changedAt = now
  }

  undo(): Project { return this.#step(this.#past, this.#future) }
  redo(): Project { return this.#step(this.#future, this.#past) }

  #step(from: Project[], to: Project[]): Project {
    const project = from.pop()
    if (project) {
      to.push(this.#present)
      this.#present = project
      this.#field = undefined
    }
    return this.#present
  }
}
