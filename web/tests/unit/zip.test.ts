import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { describe, expect, test } from 'vitest'
import { addClip, addPart } from '../../src/model/edit.ts'
import { type Media, newClip, newPart, type Project, ProjectError } from '../../src/model/project.ts'
import { exportZip, importZip, safeName, ZipError } from '../../src/store/zip.ts'
import { goal, match, mine, text } from './samples.ts'

const contents: Record<string, string> = { match: 'the recording', track: 'la la la', badge: 'png' }
const getFile = async (media: Media) =>
  media.id in contents ? new Blob([contents[media.id]!]) : undefined
const light = { includeRecording: false }

const sized = (size: number) => async () => ({ size } as Blob)

async function unpack(blob: Blob | undefined): Promise<Record<string, string>> {
  const files = unzipSync(new Uint8Array(await blob!.arrayBuffer()))
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]))
}

/** The project with ids replaced by the order they first appear in. */
function withoutIds(project: Project): unknown {
  const seen: string[] = []
  return JSON.parse(JSON.stringify(project), (key, value) => {
    if (key !== 'id' && key !== 'mediaId') return value
    if (!seen.includes(value)) seen.push(value)
    return seen.indexOf(value)
  })
}

function ids(project: Project): string[] {
  return [...JSON.stringify(project).matchAll(/"(?:id|mediaId)":"([^"]+)"/g)].map((m) => m[1]!)
}

/** A zip with a good project.json, unless replaced. */
function zipped(files: Zippable): Blob {
  const all = { 'project.json': strToU8(JSON.stringify(goal())), ...files }
  return new Blob([zipSync(all) as Uint8Array<ArrayBuffer>])
}

const CENTRAL = 0x02014b50
/** Changes the zip's own list of files, once for each file. */
async function patched(blob: Blob, change: (view: DataView, at: number) => void): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  for (let i = 0; i + 4 <= bytes.length; i++)
    if (view.getUint32(i, true) === CENTRAL) change(view, i)
  return new Blob([bytes])
}

/** A place to write that remembers how it ended. */
function target() {
  const seen = { end: '', written: 0 }
  const writable = new WritableStream<Uint8Array>({
    write(chunk) { seen.written += chunk.length },
    close() { seen.end = 'closed' },
    abort() { seen.end = 'aborted' },
  })
  return { seen, writable }
}

/** Changes the list's entry for one file, found by its real size. */
const spoiled = (size: number, change: (view: DataView, at: number) => void) => patched(
  zipped({ 'track.wav': new Uint8Array(size), 'badge.png': strToU8('png') }),
  (v, i) => { if (v.getUint32(i + 24, true) === size) change(v, i) })

describe('export', () => {
  test('is flat: the project, a script per clip, a note and the media', async () => {
    const { blob, missing, skipped } = await exportZip(goal(), getFile, light)
    const files = await unpack(blob)
    expect(Object.keys(files).toSorted())
      .toEqual(['Goal.clj', 'READ-ME.md', 'badge.png', 'project.json', 'track.wav'])
    expect(JSON.parse(files['project.json']!)).toEqual(goal())
    expect(files['Goal.clj']).toContain('; Goal, made with Clipscript Studio')
    expect(files['track.wav']).toBe('la la la')
    expect(files['READ-ME.md']).toContain('make-video.sh Goal.clj Goal.mp4')
    expect(files['READ-ME.md']).toContain('    match.mkv\n')
    expect({ missing, skipped }).toEqual({ missing: [], skipped: [] })
  })

  test('includes the recording when asked', async () => {
    const files = await unpack((await exportZip(goal(), getFile, { includeRecording: true })).blob)
    expect(files['match.mkv']).toBe('the recording')
    expect(files['READ-ME.md']).not.toContain('Put')
  })

  test('scripts have safe names that differ on every computer', async () => {
    let project = goal()
    for (const name of ['Goal', 'goal', '../../etc/passwd', 'CON', 'com¹', '🎉🎉', 'track', '-rf $(x)'])
      project = addClip(project, { ...project.clips[0]!, id: newClip('x').id, name })
    project = { ...project, media: [...project.media, { ...match, id: 'v', name: 'track.mp4' }] }
    const names = Object.keys(await unpack((await exportZip(project, getFile, light)).blob))
    expect(names.filter((name) => name.endsWith('.clj'))).toEqual(['Goal.clj', 'Goal-2.clj',
      'goal-3.clj', 'etc-passwd.clj', 'clip-CON.clj',
      'clip-com¹.clj', 'clip.clj', 'track-2.clj', 'rf-x.clj'])
  })

  test('a clip that has no script does not stop the rest', async () => {
    let project = addClip(goal(), newClip('Empty'))
    project = { ...project, clips: [...project.clips, {
      ...goal().clips[0]!, id: 'party', name: 'Party', finish: [text('e', '🎉')] }] }
    const { blob, skipped } = await exportZip(project, getFile, light)
    expect(skipped).toEqual([
      { clip: 'Empty', reason: 'Empty has no cuts yet, so there is no script to make.' },
      { clip: 'Party', reason: '“🎉” on the whole clip: the caption font has no character 🎉.' }])
    const files = await unpack(blob)
    expect(Object.keys(files).filter((name) => name.endsWith('.clj'))).toEqual(['Goal.clj'])
    expect(files['READ-ME.md']).toContain('Empty has no cuts yet')
    expect(files['READ-ME.md']).toContain('Party: “🎉” on the whole clip: the caption font')
    expect(JSON.parse(files['project.json']!).clips).toHaveLength(3)
  })

  test('says which files it could not get', async () => {
    const { blob, missing } = await exportZip(goal(), async () => undefined, light)
    expect(missing.map((one) => one.name)).toEqual(['track.wav', 'badge.png'])
    expect((await unpack(blob))['READ-ME.md']).toContain('    track.wav\n')
  })

  test('refuses what would not fit in memory, or in a zip', async () => {
    const withRecording = { includeRecording: true }
    await expect(exportZip(goal(), sized(2 ** 30), withRecording))
      .rejects.toThrow(/over 1 GB.*recording/)
    let opened = false
    const writable = new WritableStream({ write() { opened = true } })
    await expect(exportZip(goal(), sized(2 ** 32), { ...withRecording, writable }))
      .rejects.toThrow(/4 GB/)
    expect(opened).toBe(false)
  })

  test('streams: it reads no faster than the disk writes', async () => {
    const chunk = new Uint8Array(100_000).fill(7)
    let [read, written, ahead, closed] = [0, 0, 0, false]
    const recording = {
      size: chunk.length * 50,
      stream: () => new ReadableStream({
        pull(controller) {
          if (read === 50) return controller.close()
          read++
          return controller.enqueue(chunk)
        },
      }),
    } as Blob
    const writable = new WritableStream<Uint8Array>({
      async write(data) {
        await new Promise((done) => { setTimeout(done, 1) })
        written += data.length
        ahead = Math.max(ahead, read * chunk.length - written)
      },
      close() { closed = true },
    })
    const progress: number[] = []
    const { blob } = await exportZip(goal(),
      async (media) => media.id === 'match' ? recording : getFile(media),
      { includeRecording: true, writable, onProgress: (share) => { progress.push(share) } })
    expect(blob).toBeUndefined()
    expect([read, closed]).toEqual([50, true])
    expect(written).toBeGreaterThan(chunk.length * 50)
    expect(ahead).toBeLessThan(chunk.length * 5)
    expect(progress.at(-1)).toBe(1)
    expect(progress).toEqual(progress.toSorted((a, b) => a - b))
  })

  test('any failure before writing also ends the file', async () => {
    const big = target()
    await expect(exportZip(goal(), sized(2 ** 32), { includeRecording: true, writable: big.writable }))
      .rejects.toThrow(ZipError)
    expect(big.seen).toEqual({ end: 'aborted', written: 0 })
    const denied = target()
    await expect(exportZip(goal(), async () => { throw new Error('no permission') },
      { ...light, writable: denied.writable })).rejects.toThrow('no permission')
    expect(denied.seen).toEqual({ end: 'aborted', written: 0 })
  })
  test('can be cancelled, even while waiting for the disk', async () => {
    let stopped = false
    /** At most 200 pieces, 1 ms apart; it can also stop answering. */
    const slowFile = (stuckAfter: number) => ({
      size: 5e6, stream: () => {
        let reads = 0
        return new ReadableStream({
          async pull(controller) {
            if (++reads > stuckAfter) await new Promise(() => {})
            await new Promise((done) => { setTimeout(done, 1) })
            if (reads > 200) controller.close()
            else controller.enqueue(new Uint8Array(1000))
          },
          cancel() { stopped = true },
        })
      },
    }) as Blob
    for (const stuckAfter of [3, 1000]) {
      stopped = false
      const { seen, writable } = target()
      const cancel = new AbortController()
      setTimeout(() => cancel.abort(), 20)
      await expect(exportZip(goal(), async () => slowFile(stuckAfter),
        { ...light, writable, signal: cancel.signal })).rejects.toMatchObject({ name: 'AbortError' })
      expect([seen.end, stopped]).toEqual(['aborted', true])
    }
    const { seen, writable } = target()
    await expect(exportZip(goal(), getFile, { ...light, writable, signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(seen).toEqual({ end: 'aborted', written: 0 })
  })

  test('can be cancelled without media, and without a place to write', async () => {
    const plain = { ...goal(), media: [match] }
    plain.clips[0]!.finish = []
    for (const cancelAt of [1, 2, 3]) {
      const cancel = new AbortController()
      let [writes, end] = [0, '']
      const writable = new WritableStream<Uint8Array>({
        write() { if (++writes === cancelAt) cancel.abort() },
        close() { end = 'closed' },
        abort() { end = 'aborted' },
      })
      await expect(exportZip(plain, getFile, { ...light, writable, signal: cancel.signal }))
        .rejects.toMatchObject({ name: 'AbortError' })
      expect(end).toBe('aborted')
    }
    // At the very last moment, when everything is written but not closed.
    const last = new AbortController()
    const { seen, writable } = target()
    await expect(exportZip(plain, getFile,
      { ...light, writable, signal: last.signal, onProgress: () => last.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(seen.end).toBe('aborted')

    const cancel = new AbortController()
    await expect(exportZip(goal(), getFile,
      { ...light, signal: cancel.signal, onProgress: () => cancel.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' })
  })

  test('a failure leaves nothing that looks finished', async () => {
    let end = ''
    const writable = new WritableStream({ close() { end = 'closed' }, abort() { end = 'aborted' } })
    const broken = {
      size: 5, stream: () => new ReadableStream({ start(c) { c.error(new Error('file moved')) } }),
    } as Blob
    await expect(exportZip(goal(), async () => broken, { ...light, writable }))
      .rejects.toThrow('file moved')
    expect(end).toBe('aborted')
  })
})

test('safe names keep letters of every language', () => {
  expect(safeName('Γκολ στο 90\'')).toBe('Γκολ-στο-90')
  expect(safeName('v1.2 final')).toBe('v1.2-final')
  expect(safeName('é'.repeat(500)).length).toBeLessThanOrEqual(60)
})

test('only fonts that a text uses go along, and come back', async () => {
  const project = goal()
  project.media.push({ ...mine, size: 4 }, { ...mine, id: 'spare', name: 'spare.ttf' })
  project.clips[0]!.parts[0]!.effects.push(text('f', 'Hi', { font: 'mine' }))
  const { blob, missing } = await exportZip(project,
    async (media) => media.kind === 'font' ? new Blob(['font']) : getFile(media), light)
  expect(missing).toEqual([])
  const files = await unpack(blob)
  expect(files[mine.name]).toBe('font')
  expect(JSON.stringify(files)).not.toContain('spare')
  const back = await importZip(blob!)
  const font = back.project.media.find((one) => one.kind === 'font')!
  expect(font.id).not.toBe('mine')
  expect(back.project.clips[0]!.parts[0]!.effects.at(-1)).toMatchObject({ words: 'Hi', font: font.id })
  expect(await back.files.get(font.id)!.text()).toBe('font')
})

describe('import', () => {
  test('gives back the project with new ids, and its files', async () => {
    const { blob } = await exportZip(goal(), getFile, light)
    const { project, files, missing } = await importZip(blob!)
    expect(withoutIds(project)).toEqual(withoutIds({
      ...goal(), media: goal().media.map((one) =>
        one.id === 'match' ? one : { ...one, size: contents[one.id]!.length }) }))
    expect(ids(project).filter((id) => ids(goal()).includes(id))).toEqual([])
    expect(missing.map((one) => one.media.name)).toEqual(['match.mkv'])
    const music = files.get(project.media[1]!.id)!
    expect([music.name, music.lastModified, await music.text()]).toEqual(['track.wav', 2, 'la la la'])
    expect(files.size).toBe(2)
  })

  test('twice gives two projects', async () => {
    const { blob } = await exportZip(goal(), getFile, light)
    const [first, second] = [await importZip(blob!), await importZip(blob!)]
    expect(first.project.id).not.toBe(second.project.id)
  })

  test('accents may be stored differently, as macOS does', async () => {
    const project = goal()
    project.media[1]!.name = 'caf\u00e9.wav'
    const { missing } = await importZip(zipped({
      'project.json': strToU8(JSON.stringify(project)), 'cafe\u0301.wav': strToU8('x') }))
    expect(missing.map((one) => one.media.name)).toEqual(['match.mkv', 'badge.png'])
  })

  test.each<[string, () => Blob | Promise<Blob>, RegExp]>([
    ['something else', () => new Blob(['hello']), /not a zip/],
    ['nothing', () => new Blob([]), /not a zip/],
    ['half a zip', () => { const zip = zipped({}); return zip.slice(0, zip.size - 30) }, /not a zip/],
    ['no project', () => new Blob([zipSync({ 'a.txt': strToU8('x') }) as Uint8Array<ArrayBuffer>]),
      /no project\.json/],
    ['a folder', () => zipped({ 'media/track.wav': strToU8('x') }), /folder/],
    ['a Windows folder', () => zipped({ 'media\\track.wav': strToU8('x') }), /folder/],
    ['the folder above', () => zipped({ '../track.wav': strToU8('x') }), /folder/],
    ['just two dots', () => zipped({ '..': strToU8('x') }), /folder/],
    ['a project that is not JSON', () => zipped({ 'project.json': strToU8('{oops') }),
      /project\.json/],
    ['a project over 5 MB', () => zipped({ 'project.json': new Uint8Array(5 * 2 ** 20 + 1) }),
      /5 MB/],
    ['a project over 5 MB, not compressed',
      () => zipped({ 'project.json': [new Uint8Array(5 * 2 ** 20 + 1), { level: 0 }] }), /5 MB/],
    ['over 500 files', () => zipped(Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`${i}.txt`, new Uint8Array()]))), /500 files/],
    ['the same name twice', () => zipped({ 'a.txt': strToU8('x'), 'A.TXT': strToU8('y') }), /twice/],
    ['a password', () => patched(zipped({}), (v, i) => v.setUint16(i + 8, 1, true)), /password/],
    ['an unknown compression', () => patched(zipped({}), (v, i) => v.setUint16(i + 10, 12, true)),
      /compress/],
    ['data outside the file', () => patched(zipped({}), (v, i) => v.setUint32(i + 42, 2 ** 31, true)),
      /damaged/],
    ['a project far larger than it claims', () => patched(
      zipped({ 'project.json': new Uint8Array(50 * 2 ** 20) }),
      (v, i) => v.setUint32(i + 24, 100, true)), /damaged|5 MB/],
    ['a project whose checksum is wrong', () => patched(zipped({}),
      (v, i) => v.setUint32(i + 16, 1, true)), /damaged/],
    ['a zip in the format for very large files', () => patched(zipped({}),
      (v, i) => v.setUint32(i + 24, 0xffffffff, true)), /zip64/],
  ])('%s is refused', async (_, make, reason) => {
    const error = await importZip(await make()).catch((problem: unknown) => problem)
    expect(error).toBeInstanceOf(ZipError)
    expect((error as Error).message).toMatch(reason)
  })

  test('files that macOS adds are ignored', async () => {
    const { missing } = await importZip(zipped({
      '__MACOSX/._track.wav': strToU8('x'), '__MACOSX/': new Uint8Array(), 'track.wav': strToU8('x') }))
    expect(missing.map((one) => one.media.name)).toEqual(['match.mkv', 'badge.png'])
  })

  describe('a bad media file is listed with the reason, and the rest is imported', () => {
    test.each<[string, (view: DataView, at: number) => void, RegExp]>([
      ['larger than it claims', (v, i) => v.setUint32(i + 24, 999, true), /damaged/],
      ['smaller than it claims', (v, i) => v.setUint32(i + 24, 1001, true), /damaged/],
      ['with a wrong checksum', (v, i) => v.setUint32(i + 16, 1, true), /damaged/],
      ['outside the zip', (v, i) => v.setUint32(i + 42, 2 ** 31, true), /damaged/],
      ['with a password', (v, i) => v.setUint16(i + 8, 1, true), /password/],
      ['in an unknown compression', (v, i) => v.setUint16(i + 10, 12, true), /compress/],
      ['in the format for very large files', (v, i) => v.setUint32(i + 20, 0xffffffff, true), /zip64/],
      ['over the limit', (v, i) => v.setUint32(i + 24, 2 ** 31, true), /too large.*[Uu]npack the zip/],
    ])('%s', async (_, change, reason) => {
      const { project, files, missing } = await importZip(await spoiled(1000, change))
      expect(missing.map((one) => one.media.name)).toEqual(['match.mkv', 'track.wav'])
      expect(missing[0]).not.toHaveProperty('reason')
      expect(missing[1]!.reason).toMatch(reason)
      expect([...files.values()].map((file) => file.name)).toEqual(['badge.png'])
      expect(project.media.every((one) => !('reason' in one))).toBe(true)
    })
  })

  test('files that are too large to unpack are missing, and smaller ones still fit', async () => {
    const zip = zipped({ 'track.wav': new Uint8Array(1000), 'badge.png': new Uint8Array(300) })
    const { files, missing } = await importZip(zip, { unpacked: 999 })
    expect([...files.values()].map((file) => file.name)).toEqual(['badge.png'])
    expect(missing[1]).toMatchObject({ media: { name: 'track.wav' }, reason:
      'track.wav is too large to unpack here. Unpack the zip yourself, then choose the file.' })
    // Together they are over the limit.
    const both = await importZip(zip, { unpacked: 1200 })
    expect(both.missing.map((one) => one.media.name)).toEqual(['match.mkv', 'badge.png'])
    // Files that aren't compressed take no memory.
    const stored = zipped({ 'track.wav': [new Uint8Array(1000), { level: 0 }] })
    expect((await importZip(stored, { unpacked: 999 })).files.size).toBe(1)
  })

  test('an invalid or newer project says so', async () => {
    const newer = zipped({ 'project.json': strToU8(JSON.stringify({ ...goal(), version: 4 })) })
    await expect(importZip(newer)).rejects.toThrow('made by a newer version')
    const broken = zipped({ 'project.json': strToU8(JSON.stringify({ ...goal(), clips: 3 })) })
    await expect(importZip(broken)).rejects.toThrow(ProjectError)
  })

  test('edits still work on what was imported', async () => {
    const { project } = await importZip(zipped({}))
    const next = addPart(project, project.clips[0]!.id, newPart(project.media[0]!.id, 1, 2))
    expect(next.clips[0]!.parts).toHaveLength(3)
  })
})
