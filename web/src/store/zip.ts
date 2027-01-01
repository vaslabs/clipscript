/**
 * A project as a zip: project.json, a script per clip, a note and the media, side by side, as
 * that is where scripts look for files. Only project.json is read back.
 *
 * Nothing here touches the database: files come in and go out as Blobs.
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import {
  type Clip, type Effect, fileIn, type Id, type Media, newId, parseProject, type Project, sameNameKey, toStore, withoutSpareFonts,
} from '../model/project.ts'
import { generateScript, ScriptProblem } from '../script/generate.ts'
import { whyNoScript } from '../script/why.ts'

/** Why a zip can't be written or read. The message is for people. */
export class ZipError extends Error {
  override name = 'ZipError'
}

const MB = 2 ** 20
const GB = 2 ** 30
const MAX_PROJECT = 5 * MB
const MAX_FILES = 500
/** Without a file to stream to, the whole zip is held by the browser. */
const MAX_IN_MEMORY = GB
/** Our own small files need some room too. */
const OWN_FILES = 16 * MB

// Export

export type ExportOptions = {
  includeRecording: boolean
  /**
   * Where to write, such as Chrome's `handle.createWritable()`. It is closed at the end, or
   * aborted on failure. Without it you get a Blob.
   */
  writable?: WritableStream<Uint8Array>
  /** From 0 to 1. */
  onProgress?: (share: number) => void
  /** Stops the export, which then throws the signal's reason, an AbortError. */
  signal?: AbortSignal
}
export type ExportResult = {
  /** The zip, unless it went to `writable`. */
  blob?: Blob
  /** Clips that have no script, and why. They are still in project.json. */
  skipped: { clip: string; reason: string }[]
  /** Files that should be inside but that `getFile` didn't have. */
  missing: Media[]
}

/** A name that is safe as a file on every computer and in a command, without its ending. */
export function safeName(name: string): string {
  const cleaned = Array.from(name.normalize('NFC').replace(/[^\p{L}\p{N}\p{M}._]+/gu, '-'))
    .slice(0, 60).join('').replace(/^[-.]+|[-.]+$/g, '')
  if (!cleaned) return 'clip'
  // Windows keeps these names for itself.
  const kept = /^(?:con|prn|aux|nul|(?:com|lpt)[\d¹²³])(?:\.|$)/i.test(cleaned)
  return kept ? `clip-${cleaned}` : cleaned
}

/** Names for the clips' files, unlike each other and any media, both as .clj and as .mp4. */
function clipNames(project: Project): string[] {
  const taken = new Set(project.media.map((one) => sameNameKey(one.name)))
  return project.clips.map((clip) => {
    const wanted = safeName(clip.name)
    for (let i = 1; ; i++) {
      const name = i === 1 ? wanted : `${wanted}-${i}`
      const keys = ['.clj', '.mp4'].map((ending) => sameNameKey(name + ending))
      if (keys.some((key) => taken.has(key))) continue
      keys.forEach((key) => taken.add(key))
      return name
    }
  })
}

function indented(lines: string[]): string {
  return lines.map((line) => `    ${line}\n`).join('')
}

function note(project: Project, names: string[], skipped: ExportResult['skipped'],
  outside: Media[]): string {
  const sections = [`# ${project.name.replace(/\s+/g, ' ')}\n\nMade with Clipscript Studio.\n`,
    '## Edit it again\n\nOpen Clipscript Studio and import the zip. It restores the project from\n'
    + '`project.json`. Changes to the `.clj` files are not read back.\n']
  if (names.length) {
    sections.push('## Make the videos yourself\n\nGet Clipscript from '
      + 'https://github.com/vaslabs/clipscript and unpack this zip into a folder.\n')
    if (outside.length) {
      sections.push('Put these files in the same folder, with exactly these names:\n\n'
        + indented(outside.map((one) => one.name)))
    }
    sections.push('Then, in that folder:\n\n'
      + indented(names.map((name) => `/path/to/clipscript/make-video.sh ${name}.clj ${name}.mp4`)))
  }
  if (skipped.length) {
    sections.push('## Clips without a script\n\n' + indented(
      skipped.map(({ clip, reason }) => `${clip}: ${reason}`.replace(/\s+/g, ' '))))
  }
  return sections.join('\n')
}

/**
 * Writes a project as a zip. `getFile` gives the contents of a media file, or undefined if it
 * isn't at hand. Throws ZipError if it would be too big. Whatever goes wrong, `writable` is
 * aborted, so that no half-written file is left.
 */
export async function exportZip(whole: Project,
  getFile: (media: Media) => Promise<Blob | undefined>, options: ExportOptions,
): Promise<ExportResult> {
  const project = withoutSpareFonts(whole)
  const memory = options.writable ? undefined : memoryTarget()
  const writer = (options.writable ?? memory!.writable).getWriter()
  try {
    options.signal?.throwIfAborted()
    const { own, inside, skipped, missing } = await contents(project, getFile, options)
    const total = inside.reduce((sum, [, file]) => sum + file.size, 0)
    checkSize(total, options)
    options.signal?.throwIfAborted()
    await writeZip(writer, own, inside,
      (done) => options.onProgress?.(total ? done / total : 1), options.signal)
    options.signal?.throwIfAborted()
    await writer.close()
    return { ...(memory && { blob: memory.blob() }), skipped, missing }
  } catch (error) {
    await writer.abort(error).catch(() => {})
    throw error
  }
}

/** Everything that goes inside: our own texts, and the media. */
async function contents(project: Project, getFile: (media: Media) => Promise<Blob | undefined>,
  { includeRecording }: ExportOptions) {
  const own: [name: string, text: string][] = []
  const skipped: ExportResult['skipped'] = []
  const names = clipNames(project).filter((name, i) => {
    const clip = project.clips[i]!
    try {
      own.push([`${name}.clj`, generateScript(project, clip.id)])
      return true
    } catch (error) {
      if (!(error instanceof ScriptProblem)) throw error
      skipped.push({ clip: clip.name, reason: whyNoScript(clip, error) })
      return false
    }
  })

  const inside: [name: string, file: Blob][] = []
  const missing: Media[] = []
  const outside: Media[] = []
  for (const media of project.media) {
    const wanted = media.kind !== 'recording' || includeRecording
    const file = wanted ? await getFile(media) : undefined
    if (file) {
      inside.push([media.name, file])
      continue
    }
    outside.push(media)
    if (wanted) missing.push(media)
  }
  const json = JSON.stringify(toStore(project), null, 2)
  own.unshift(['project.json', json])
  own.push(['READ-ME.md', note(project, names, skipped, outside)])
  if (new Blob([json]).size > MAX_PROJECT || own.length + inside.length > MAX_FILES)
    throw new ZipError('This project has too many clips or files for one zip.')
  return { own, inside, skipped, missing }
}

function checkSize(total: number, { writable, includeRecording }: ExportOptions): void {
  const advice = includeRecording ? ' Leave the recording out, and keep it next to the zip.' : ''
  // Beyond this, zips need another format, which fflate doesn't write.
  if (total > 4 * GB - OWN_FILES) throw new ZipError(`A zip can hold at most 4 GB.${advice}`)
  if (!writable && total > MAX_IN_MEMORY - OWN_FILES)
    throw new ZipError(`This browser can't save a zip over 1 GB.${advice}`)
}

/** Collects the zip in Blobs, which the browser may keep on disk. */
function memoryTarget() {
  const blobs: Blob[] = []
  let chunks: Uint8Array[] = []
  let size = 0
  const pack = () => {
    blobs.push(new Blob(chunks as Uint8Array<ArrayBuffer>[]))
    chunks = []
    size = 0
  }
  return {
    writable: new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push(chunk)
        size += chunk.length
        if (size > 16 * MB) pack()
      },
    }),
    blob() {
      pack()
      return new Blob(blobs, { type: 'application/zip' })
    },
  }
}

/**
 * Marks an entry as a normal file from Unix. Without all three, `unzip` on Linux garbles names
 * that aren't in English, and 7z reports errors.
 */
function fromUnix<T extends ZipDeflate | ZipPassThrough>(entry: T): T {
  const flag = 'flag' in entry ? entry.flag : 0
  return Object.assign(entry, { os: 3, attrs: (0o100644 << 16) >>> 0, flag: flag | 4 })
}

async function writeZip(writer: WritableStreamDefaultWriter<Uint8Array>,
  own: [name: string, text: string][], files: [name: string, file: Blob][],
  progress: (done: number) => void, signal?: AbortSignal): Promise<void> {
  let ready: Uint8Array[] = []
  const problems: Error[] = []
  const zip = new Zip((error, chunk) => {
    if (error) problems.push(error)
    else ready.push(chunk)
  })
  // Waits for the disk, so that a recording never piles up in memory.
  const flush = async () => {
    if (problems[0]) throw problems[0]
    const chunks = ready
    ready = []
    for (const chunk of chunks) await writer.write(chunk)
  }
  for (const [name, text] of own) {
    signal?.throwIfAborted()
    const entry = fromUnix(new ZipDeflate(name))
    zip.add(entry)
    entry.push(new TextEncoder().encode(text), true)
    await flush()
  }
  let done = 0
  for (const [name, file] of files) {
    signal?.throwIfAborted()
    // Video, music and pictures are compressed already.
    const entry = fromUnix(new ZipPassThrough(name))
    zip.add(entry)
    const reader = file.stream().getReader()
    // Also ends a read that is still waiting.
    const stop = () => { reader.cancel(signal?.reason).catch(() => {}) }
    signal?.addEventListener('abort', stop)
    try {
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        signal?.throwIfAborted()
        entry.push(next.value)
        await flush()
        done += next.value.length
        progress(done)
      }
      signal?.throwIfAborted()
    } catch (error) {
      stop()
      throw error
    } finally {
      signal?.removeEventListener('abort', stop)
    }
    entry.push(new Uint8Array(), true)
  }
  zip.end()
  await flush()
  progress(done)
}

// Import

export type ImportResult = {
  /** A new project, with new ids. */
  project: Project
  /** The contents of the media that were inside, by the new media ids. */
  files: Map<Id, File>
  /**
   * Media the person has to choose again, such as the recording. `reason` is a sentence for
   * people, if the file was inside but couldn't be used.
   */
  missing: { media: Media; reason?: string }[]
}

/**
 * Reads a zip from `exportZip`. It may come from anyone, so nothing it says is believed. Stored
 * files stay slices of the zip, so a recording inside takes no memory. Throws ZipError or
 * ProjectError, both with a message for people. A media file that can't be read doesn't stop
 * the rest: it is `missing`, with a reason. `limits.unpacked` is how many bytes compressed media
 * may take together.
 */
export async function importZip(zip: Blob, limits = { unpacked: MAX_IN_MEMORY },
): Promise<ImportResult> {
  const entries = await readEntries(zip)
  const json = entries.get('project.json')
  if (!json) throw new ZipError('There is no project.json in this zip, so it is not a project.')
  if (json.size > MAX_PROJECT && !json.problem)
    throw new ZipError('The project.json in this zip is over 5 MB.')
  const text = await (await unpack(zip, json, true)).text()
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ZipError('The project.json in this zip is damaged.')
  }
  const project = withNewIds(parseProject(value))

  const files = new Map<Id, File>()
  const all: Media[] = []
  const missing: ImportResult['missing'] = []
  let room = limits.unpacked
  for (const media of project.media) {
    const entry = entries.get(sameNameKey(media.name))
    try {
      if (!entry) {
        missing.push({ media })
        all.push(media)
        continue
      }
      if (entry.compressed && entry.size > room && !entry.problem) {
        throw new ZipError(`${media.name} is too large to unpack here. `
          + 'Unpack the zip yourself, then choose the file.')
      }
      // A recording can be many gigabytes, and adding it all up would take long. If it is
      // damaged, playing it will show.
      const inside = await unpack(zip, entry, media.kind !== 'recording')
      if (entry.compressed) room -= inside.size
      files.set(media.id, new File([inside], media.name, { lastModified: media.lastModified }))
      all.push({ ...media, size: inside.size })
    } catch (error) {
      if (!(error instanceof ZipError)) throw error
      missing.push({ media, reason: error.message })
      all.push(media)
    }
  }
  return { project: { ...project, media: all }, files, missing }
}

function withNewIds(project: Project): Project {
  const media = new Map(project.media.map((one) => [one.id, newId()]))
  const effects = (list: Effect[]) => list.map((one): Effect => {
    const file = fileIn(one)
    const next = file && media.get(file)
    return { ...one, id: newId(), ...(next && (one.type === 'text' ? { font: next } : { mediaId: next })) } as Effect
  })
  return {
    ...project, id: newId(),
    media: project.media.map((one) => ({ ...one, id: media.get(one.id)! })),
    clips: project.clips.map((clip): Clip => ({
      ...clip, id: newId(), finish: effects(clip.finish),
      parts: clip.parts.map((part) => ({
        ...part, id: newId(), mediaId: media.get(part.mediaId)!, effects: effects(part.effects),
      })),
    })),
  }
}

type Entry = {
  compressed: boolean
  packedSize: number
  size: number
  offset: number
  checksum: number
  /** Why it can't be read, if that is known already. */
  problem?: string
}

const DAMAGED = 'This file is damaged inside the zip. Export it again, or copy the zip again.'
const DAMAGED_ZIP = 'This zip is damaged. Export it again, or copy it again.'
const ZIP64 = 'This was zipped in the format for very large files (zip64), which can\'t be read '
  + 'here. Unpack the zip, and zip the files again.'
const END = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
/** The size that means "too big for this field". */
const HUGE = 0xffffffff

async function view(blob: Blob, start: number, end: number): Promise<DataView<ArrayBuffer>> {
  return new DataView(await blob.slice(start, end).arrayBuffer())
}

/** The list of files, by `sameNameKey`, which is at the end of a zip. */
async function readEntries(zip: Blob): Promise<Map<string, Entry>> {
  const tailStart = Math.max(0, zip.size - 22 - 0xffff)
  const tail = await view(zip, tailStart, zip.size)
  let end = tail.byteLength - 22
  while (end >= 0 && !(tail.getUint32(end, true) === END
    && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength)) end--
  if (end < 0) throw new ZipError('This is not a zip file, or part of it is missing.')
  const count = tail.getUint16(end + 10, true)
  const size = tail.getUint32(end + 12, true)
  const offset = tail.getUint32(end + 16, true)
  if (count === 0xffff || size === HUGE || offset === HUGE) throw new ZipError(ZIP64)
  if (count > MAX_FILES) throw new ZipError(`This zip has more than ${MAX_FILES} files.`)
  if (size > MAX_PROJECT || offset + size > tailStart + end) throw new ZipError(DAMAGED_ZIP)

  const list = await view(zip, offset, offset + size)
  const entries = new Map<string, Entry>()
  let at = 0
  for (let i = 0; i < count; i++) {
    if (at + 46 > size || list.getUint32(at, true) !== CENTRAL) throw new ZipError(DAMAGED_ZIP)
    const nameSize = list.getUint16(at + 28, true)
    const next = at + 46 + nameSize + list.getUint16(at + 30, true) + list.getUint16(at + 32, true)
    if (next > size) throw new ZipError(DAMAGED_ZIP)
    const name = decodeName(new Uint8Array(list.buffer, at + 46, nameSize))
    // Added by macOS, with nothing in it for us.
    if (name.startsWith('__MACOSX/')) {
      at = next
      continue
    }
    if (/[/\\]/.test(name) || name === '..' || name === '.') {
      throw new ZipError('This zip has folders in it. Zip the files themselves, '
        + 'not the folder they are in.')
    }
    const method = list.getUint16(at + 10, true)
    const entry: Entry = {
      compressed: method === 8, checksum: list.getUint32(at + 16, true),
      packedSize: list.getUint32(at + 20, true), size: list.getUint32(at + 24, true),
      offset: list.getUint32(at + 42, true),
    }
    if ([entry.packedSize, entry.size, entry.offset].includes(HUGE)) entry.problem = ZIP64
    else if (list.getUint16(at + 8, true) & 1) entry.problem = 'This was zipped with a password.'
    else if (method !== 0 && method !== 8)
      entry.problem = 'This zip uses a kind of compression that can\'t be read here.'
    else if (entry.offset + 30 + entry.packedSize > offset) entry.problem = DAMAGED
    const key = sameNameKey(name)
    if (entries.has(key)) throw new ZipError(`This zip has the name ${name} twice.`)
    entries.set(key, entry)
    at = next
  }
  return entries
}

function decodeName(bytes: Uint8Array<ArrayBuffer>): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const CRC = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value
})

/** An entry's contents. Counts the bytes that really come out, not what the zip claims. */
async function unpack(zip: Blob, entry: Entry, checkSum: boolean): Promise<Blob> {
  if (entry.problem) throw new ZipError(entry.problem)
  const header = await view(zip, entry.offset, entry.offset + 30)
  if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL) throw new ZipError(DAMAGED)
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
  const packed = zip.slice(start, start + entry.packedSize)
  if (packed.size !== entry.packedSize) throw new ZipError(DAMAGED)
  if (!entry.compressed && !checkSum) {
    if (packed.size !== entry.size) throw new ZipError(DAMAGED)
    return packed
  }

  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  let checksum = 0xffffffff
  const bytes = packed.stream()
  const reader = (entry.compressed
    ? bytes.pipeThrough(new DecompressionStream('deflate-raw')) : bytes).getReader()
  for (;;) {
    const next = await reader.read().catch(() => { throw new ZipError(DAMAGED) })
    if (next.done) break
    size += next.value.length
    if (size > entry.size) {
      await reader.cancel().catch(() => {})
      throw new ZipError(DAMAGED)
    }
    if (checkSum) {
      for (const byte of next.value)
        checksum = (checksum >>> 8) ^ CRC[(checksum ^ byte) & 0xff]!
    }
    if (entry.compressed) chunks.push(next.value as Uint8Array<ArrayBuffer>)
  }
  if (size !== entry.size || checkSum && (~checksum >>> 0) !== entry.checksum)
    throw new ZipError(DAMAGED)
  return entry.compressed ? new Blob(chunks) : packed
}
