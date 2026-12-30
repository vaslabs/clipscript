/**
 * Hands finished videos and zips over as normal downloads, which never touch a file that is there
 * already. Until then each one is in a folder of its own in the browser's storage, so that it
 * doesn't have to fit into memory. Nothing outside of that folder is ever deleted here.
 */
import { download } from './files.ts'

const FOLDER = 'clipscript-finished'
/** Nothing tells when a download is done. After so many milliseconds it surely is. */
const REST = 10 * 60_000

/** Its lock is held while this tab uses it, so that no other tab removes it. */
export type Draft = { handle: FileSystemFileHandle; discard(): Promise<void> }
export type Handed = {
  name: string
  again(): void
  /** Nobody can ask for it again. It is removed once a running download is surely done. */
  letGo(): void
}

const lockOf = (file: string) => `${FOLDER}/${file}`
const folder = async (create: boolean) =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create })

/** Holds the file's lock until `free` is aborted. */
function hold(file: string, free: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    navigator.locks.request(lockOf(file), () => {
      resolve()
      return new Promise<void>((done) => free.addEventListener('abort', () => done(), { once: true }))
    }).catch(reject)
  })
}

/** A new, empty file, or null if this browser has no such storage. `ending` is such as .mp4. */
export async function newDraft(ending: string): Promise<Draft | null> {
  if (!('createWritable' in (globalThis.FileSystemFileHandle?.prototype ?? {}))) return null
  await sweep()
  const file = crypto.randomUUID() + ending
  const free = new AbortController()
  try {
    await hold(file, free.signal)
    const place = await folder(true)
    return {
      handle: await place.getFileHandle(file, { create: true }),
      async discard() {
        // It may be gone already.
        await place.removeEntry(file).catch((error: unknown) => console.warn(error))
        free.abort()
      },
    }
  } catch (error) {
    free.abort()
    console.warn(error)
    return null
  }
}

/** Starts the download. The browser may still block or cancel it, and doesn't say so. */
export function handOver(file: Blob, name: string, draft: Draft | null): Handed {
  let last = 0
  let over = false
  const again = () => {
    last = Date.now()
    download(file, name)
  }
  const tidy = () => {
    const left = last + REST - Date.now()
    if (left > 0) setTimeout(tidy, left)
    else void draft?.discard()
  }
  const letGo = () => {
    if (!over) tidy()
    over = true
  }
  again()
  return { name, again, letGo }
}

/** Removes what earlier visits left, unless a tab uses it or it may still be downloading. */
export async function sweep(): Promise<void> {
  try {
    const place = await folder(false) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
    const files: string[] = []
    for await (const file of place.keys()) files.push(file)
    await Promise.all(files.map((file) =>
      navigator.locks.request(lockOf(file), { ifAvailable: true }, async (lock) => {
        if (!lock) return
        const { lastModified } = await (await place.getFileHandle(file)).getFile()
        if (Date.now() - lastModified > REST) await place.removeEntry(file)
      })))
  } catch (error) {
    // Most people never saved anything here, so there is no such folder.
    if (!['NotFoundError', 'SecurityError', 'TypeError'].includes((error as Error).name)) console.warn(error)
  }
}

/** How many bytes the browser would still take, or null if it doesn't say. */
export async function freeRoom(): Promise<number | null> {
  const { quota, usage } = await navigator.storage?.estimate?.().catch(() => null) ?? {}
  return quota === undefined || usage === undefined ? null : Math.max(0, quota - usage)
}
