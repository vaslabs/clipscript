/** Choosing files. Chrome can remember where they are; elsewhere people choose them again. */

export type Chosen = { file: File; handle?: FileSystemFileHandle }

type Permission = { mode: 'read' }
type Handle = FileSystemFileHandle & {
  queryPermission?(options: Permission): Promise<PermissionState>
  requestPermission?(options: Permission): Promise<PermissionState>
}
type PickerType = { description: string; accept: Record<string, string[]> }
type Pickers = {
  showOpenFilePicker?(options: { id: string; types: PickerType[] }): Promise<FileSystemFileHandle[]>
  showSaveFilePicker?(options: { id: string; suggestedName: string; types: PickerType[] }):
    Promise<FileSystemFileHandle>
}
const pickers = globalThis as unknown as Pickers

const VIDEOS = ['.mkv', '.mp4', '.mov', '.webm', '.m4v']
const ZIP: PickerType = { description: 'Clipscript project', accept: { 'application/zip': ['.zip'] } }
const VIDEO: PickerType = { description: 'Recordings', accept: { 'video/*': VIDEOS } }

/** The plain way in, for browsers without the picker. It is always on the page. */
let input: HTMLInputElement | null = null
export function setInput(element: HTMLInputElement | null): void { input = element }

/** Null if the person changes their mind, or if the plain input will report the file later. */
export async function choose(kind: 'video' | 'zip'): Promise<Chosen | null> {
  if (pickers.showOpenFilePicker) {
    try {
      const [handle] = await pickers.showOpenFilePicker({
        id: kind, types: [kind === 'video' ? VIDEO : ZIP],
      })
      return handle ? { file: await handle.getFile(), handle } : null
    } catch (error) {
      if ((error as Error).name === 'AbortError') return null
      throw error
    }
  }
  if (input) {
    input.accept = kind === 'video' ? `video/*,${VIDEOS.join()}` : '.zip,application/zip'
    input.click()
  }
  return null
}

export function isZip(file: File): boolean {
  return /\.zip$/i.test(file.name) || file.type === 'application/zip'
}

/** Call it right away in the drop, before the browser forgets what was dropped. */
export async function dropped(event: DragEvent): Promise<Chosen | null> {
  const item = [...event.dataTransfer?.items ?? []].find((one) => one.kind === 'file') as
    (DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }) | undefined
  const file = item?.getAsFile()
  if (!item || !file) return null
  const handle = await item.getAsFileSystemHandle?.().catch(() => null)
  return handle?.kind === 'file' ? { file, handle: handle as FileSystemFileHandle } : { file }
}

export type Access = { file: File } | 'ask' | 'gone'

/** Opens a remembered file. With `ask`, during a click, the browser may show its question. */
export async function reopen(handle: Handle, ask = false): Promise<Access> {
  try {
    const mode = { mode: 'read' } as const
    let state = await handle.queryPermission?.(mode) ?? 'granted'
    if (state !== 'granted' && ask) state = await handle.requestPermission?.(mode) ?? 'denied'
    if (state !== 'granted') return 'ask'
    return { file: await handle.getFile() }
  } catch {
    return 'gone'
  }
}

/** False if a file was changed, moved or deleted since it was opened. */
export async function canRead(file: Blob): Promise<boolean> {
  try {
    await file.slice(0, 16).arrayBuffer()
    return true
  } catch { return false }
}

export type Target = { name: string; writable: WritableStream<Uint8Array> }

export const canStream = () => pickers.showSaveFilePicker !== undefined

/** Where to save. Null if the person changes their mind. */
export async function chooseTarget(suggestedName: string): Promise<Target | null> {
  try {
    const handle = await pickers.showSaveFilePicker!({ id: 'zip', suggestedName, types: [ZIP] })
    return { name: handle.name, writable: await handle.createWritable() }
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null
    throw error
  }
}

export function download(blob: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
