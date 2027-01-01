/** Everything Studio keeps, all of it in this browser. */
import { type DBSchema, type IDBPDatabase, openDB } from 'idb'
import { type Id, type Media, parseProject, type Project, toStore } from '../model/project.ts'

/** Where a project's file is: Chrome's pointer to it on disk, or a copy kept here. */
export type StoredFile = {
  mediaId: Id
  projectId: Id
  handle?: FileSystemFileHandle
  file?: Blob
}

export type ProjectSummary = {
  id: Id
  name: string
  updatedAt: string
  /** In all of its clips. */
  cuts: number
  /** The first recording, to recognise the same file later. */
  recording?: Media
  /** True if it can't be opened. */
  damaged: boolean
}

interface Schema extends DBSchema {
  projects: { key: Id; value: unknown }
  files: { key: Id; value: StoredFile }
}

let opened: Promise<IDBPDatabase<Schema>> | undefined

function database(): Promise<IDBPDatabase<Schema>> {
  opened ??= openDB<Schema>('clipscript-studio', 1, {
    upgrade(db) {
      db.createObjectStore('projects', { keyPath: 'id' })
      db.createObjectStore('files', { keyPath: 'mediaId' })
    },
    // A newer version of the app in another tab must not wait for this one.
    blocking: (_old, _new, event) => {
      (event.target as IDBDatabase).close()
      opened = undefined
    },
    terminated: () => { opened = undefined },
  }).catch((error: unknown) => {
    opened = undefined
    throw error
  })
  return opened
}

export async function saveProject(project: Project): Promise<void> {
  const change = (await database()).transaction('projects', 'readwrite')
  const stored = change.store.put(toStore(project))
  // Asked for right away, because a page that is closing can't answer the browser any more.
  change.commit()
  await Promise.all([stored, change.done])
}

/** A new project and its files together, or nothing at all. */
export async function createProject(project: Project, files: readonly StoredFile[]): Promise<void> {
  const change = (await database()).transaction(['projects', 'files'], 'readwrite')
  change.done.catch(() => {})
  try {
    await Promise.all([
      change.objectStore('projects').put(toStore(project)),
      ...files.map((file) => change.objectStore('files').put(file)),
    ])
  } catch (error) {
    try { change.abort() } catch { /* It has ended already. */ }
    throw error
  }
  await change.done
}

/** What is stored, unchecked, so that a damaged project can still be handed to its owner. */
export async function rawProject(id: Id): Promise<unknown> {
  return (await database()).get('projects', id)
}

/** Throws ProjectError if it can't be read. What is stored stays as it is. */
export async function loadProject(id: Id): Promise<Project | null> {
  const stored = await rawProject(id)
  return stored === undefined ? null : parseProject(stored)
}

/** Newest first. Damaged projects are listed too: they are never dropped silently. */
export async function listProjects(): Promise<ProjectSummary[]> {
  const all = await (await database()).getAll('projects')
  return all.map(summary).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function isDamaged(stored: unknown): boolean {
  try { parseProject(stored); return false } catch { return true }
}

function summary(stored: unknown): ProjectSummary {
  const from = stored as Partial<Project> & { id: Id }
  const media = Array.isArray(from.media) ? from.media : []
  const clips = Array.isArray(from.clips) ? from.clips : []
  const recording = media.find((one) => one?.kind === 'recording')
  return {
    id: from.id, name: typeof from.name === 'string' ? from.name : 'Project without a name',
    updatedAt: typeof from.updatedAt === 'string' ? from.updatedAt : '',
    cuts: clips.reduce((sum, one) => sum + (Array.isArray(one?.parts) ? one.parts.length : 0), 0),
    damaged: isDamaged(stored),
    ...(recording ? { recording } : {}),
  }
}

/** Forgets a project and the files kept for it. The recording on disk is not touched. */
export async function deleteProject(id: Id): Promise<void> {
  const change = (await database()).transaction(['projects', 'files'], 'readwrite')
  const files = change.objectStore('files')
  await change.objectStore('projects').delete(id)
  for (const file of await files.getAll())
    if (file.projectId === id) await files.delete(file.mediaId)
  await change.done
}

export async function saveFile(file: StoredFile): Promise<void> {
  await (await database()).put('files', file)
}

export async function forgetFile(mediaId: Id): Promise<void> {
  await (await database()).delete('files', mediaId)
}

export async function loadFile(mediaId: Id): Promise<StoredFile | null> {
  return await (await database()).get('files', mediaId) ?? null
}

/** The copies kept for a project, also of files that it no longer uses. */
export async function filesOf(projectId: Id): Promise<StoredFile[]> {
  return (await (await database()).getAll('files')).filter((one) => one.projectId === projectId)
}

/** Asks the browser not to clear our storage when the disk gets full. */
export function keepStorage(): void {
  navigator.storage?.persist?.().catch(() => {})
}

export type Hold = {
  /** False if another tab is editing the project. */
  mine: boolean
  release: () => void
}

/**
 * Only one tab may change a project. If another one has it, `onFree` runs once that tab is
 * closed and this one has taken over.
 */
export function holdProject(id: Id, onFree: () => void): Promise<Hold> {
  const name = `clipscript-project-${id}`
  const ending = new AbortController()
  const ended = new Promise<void>((resolve) =>
    ending.signal.addEventListener('abort', () => resolve(), { once: true }))
  const release = () => ending.abort()
  return new Promise((resolve, reject) => {
    navigator.locks.request(name, { ifAvailable: true }, (lock) => {
      resolve({ mine: lock !== null, release })
      if (lock) return ended
      navigator.locks.request(name, { signal: ending.signal }, () => {
        onFree()
        return ended
      }).catch(() => { /* This tab moved on before its turn came. */ })
      return undefined
    }).catch(reject)
  })
}
