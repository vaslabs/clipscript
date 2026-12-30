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
const SOUNDS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac']
const PICTURES = ['.png', '.jpg', '.jpeg', '.webp']
type Kind = 'video' | 'zip' | 'music' | 'image'
const TYPES: Record<Kind, PickerType> = {
  zip: ZIP,
  video: { description: 'Recordings', accept: { 'video/*': VIDEOS } },
  music: { description: 'Music', accept: { 'audio/*': SOUNDS } },
  image: { description: 'Pictures', accept: { 'image/*': PICTURES } },
}

/** The plain way in, for browsers without the picker. It is always on the page. */
let input: HTMLInputElement | null = null
let answer: ((chosen: Chosen | null) => void) | null = null
export function setInput(element: HTMLInputElement | null): void { input = element }
/** What the plain input got, or null if the person changed their mind. False if nobody asked. */
export function answered(chosen: Chosen | null): boolean {
  const asked = answer
  answer = null
  asked?.(chosen)
  return asked !== null
}

/** Null if the person changes their mind. */
export async function choose(kind: Kind): Promise<Chosen | null> {
  if (pickers.showOpenFilePicker) {
    try {
      const [handle] = await pickers.showOpenFilePicker({
        id: kind, types: [TYPES[kind]],
      })
      return handle ? { file: await handle.getFile(), handle } : null
    } catch (error) {
      if ((error as Error).name === 'AbortError') return null
      throw error
    }
  }
  if (!input) return null
  answered(null)
  const asked = new Promise<Chosen | null>((resolve) => { answer = resolve })
  input.accept = Object.entries(TYPES[kind].accept).flat(2).join()
  input.click()
  return asked
}

/** Music or a picture, by its name if the browser doesn't know its type. */
export function mediaKind(file: File): 'music' | 'image' | null {
  const ending = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase() ?? ''
  if (file.type.startsWith('audio/') || SOUNDS.includes(ending)) return 'music'
  return PICTURES.includes(ending) || file.type.startsWith('image/') ? 'image' : null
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
