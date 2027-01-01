/** Which music and pictures are really kept in this browser. */
import { signal } from '@preact/signals'
import { type Id, type Media, type Project, withoutSpareFonts } from '../model/project.ts'
import { filesOf } from '../store/db.ts'

/** Files that the browser couldn't store. They are here until the page closes. */
export const unstored = signal<ReadonlyMap<Id, File>>(new Map())
/** Files that the project uses, but that are not in this browser. */
export const missing = signal<ReadonlySet<Id>>(new Set())

/** Files that are in this browser, but that it can't open, such as from a zip that others made. */
export const broken = signal<ReadonlySet<Id>>(new Set())

/** Remembers how storing a file went: `held` is the file if it couldn't be stored. */
export function noteFile(id: Id, held?: File): void {
  const next = new Map(unstored.value)
  if (held) next.set(id, held)
  else next.delete(id)
  unstored.value = next
  for (const all of [missing, broken]) all.value = new Set([...all.value].filter((one) => one !== id))
}

const extras = (project: Project) => withoutSpareFonts(project).media.filter((one) => one.kind !== 'recording')

export const unstoredIn = (project: Project | null): Media[] =>
  // Also fonts that no text uses now, as they would be gone from the list.
  project ? project.media.filter((one) => one.kind !== 'recording' && unstored.value.has(one.id)) : []
export const missingIn = (project: Project): Media[] =>
  extras(project).filter((one) => missing.value.has(one.id))

export const listed = (all: readonly Media[]) => all.map((one) => one.name).toSorted().join(', ')
/** The names, apart by what is wrong with them. */
export function whatIsWrong(files: readonly Media[]): string {
  const unread = files.filter((one) => broken.value.has(one.id))
  const gone = files.filter((one) => !broken.value.has(one.id))
  return [gone.length && `Missing here: ${listed(gone)}.`, unread.length && `Can't be read: ${listed(unread)}.`]
    .filter(Boolean).join(' ')
}

/** Looks for the files of a project that was opened. */
export async function findMissing(project: Project): Promise<ReadonlySet<Id>> {
  const wanted = extras(project)
  if (!wanted.length) return new Set()
  const stored = new Set((await filesOf(project.id)).map((one) => one.mediaId))
  return new Set(wanted.map((one) => one.id).filter((id) => !stored.has(id) && !unstored.value.has(id)))
}
