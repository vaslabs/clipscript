import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { addClip, addEffect, addMedia, addPart } from '../../src/model/edit.ts'
import {
  type Media, newClip, newEffect, newPart, newProject, type Project,
} from '../../src/model/project.ts'
import { frameTime } from '../../src/model/time.ts'
import { exportZip, importZip } from '../../src/store/zip.ts'
import { makeRecording, numbersIn, run } from '../media.ts'
import { makeMedia, temporaryFolder, tool } from './command-line.ts'

const folder = temporaryFolder()
const recording: Media = {
  id: 'numbered', kind: 'recording', name: 'my "best" match; 2.mkv', size: 1, lastModified: 1,
  duration: 4, width: 1920, height: 1080, fps: [60, 1], hasAudio: true,
}
let project: Project
beforeAll(() => {
  makeRecording(join(folder.path, recording.name), 4)
  const [music, logo] = makeMedia(folder.path).filter((one) => one.kind !== 'recording')
  project = { ...newProject('Match'), clips: [newClip('Best "goal", ever')] }
  for (const one of [recording, music!, logo!]) project = addMedia(project, one)
  const clipId = project.clips[0]!.id
  const cut = (from: number, to: number) =>
    newPart(recording.id, frameTime(from, [60, 1]), frameTime(to, [60, 1]))
  project = addPart(addPart(project, clipId, cut(100, 130)), clipId, cut(31, 50))
  const span = { start: 0, end: 0.8 }
  project = addEffect(project, { clipId }, newEffect('music', { span, mediaId: music!.id }))

  const second = { ...newClip('Best "goal", ever'), parts: [cut(10, 100)] }
  project = addClip(project, second)
  for (const effect of [newEffect('vertical', { span }), newEffect('logo', { span, mediaId: logo!.id }),
    { ...newEffect('text', { span, at: 0.2 }), words: 'So; "good" \\' }])
    project = addEffect(project, { clipId: second.id }, effect as Parameters<typeof addEffect>[2])
}, 60_000)
afterAll(() => folder.remove())

const fromDisk = async (media: Media) => new Blob([readFileSync(join(folder.path, media.name))])

const frames = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

test('an unpacked export makes its videos with the real tool, cut at the right frames', async () => {
  const { blob, skipped } = await exportZip(project, fromDisk, { includeRecording: true })
  expect(skipped).toEqual([])
  const zip = join(folder.path, 'export.zip')
  writeFileSync(zip, new Uint8Array(await blob!.arrayBuffer()))
  const unpacked = join(folder.path, 'unpacked')
  mkdirSync(unpacked)
  // Someone else's zip reader, which also checks every checksum.
  for (const args of [['-t', zip], ['-e', zip, unpacked]]) {
    const { ok, output } = await tool('run-python.sh', ['-m', 'zipfile', ...args])
    expect(ok, output).toBe(true)
    expect(output).not.toContain('corrupted')
  }

  // Exactly the commands that the note gives.
  const commands = readFileSync(join(unpacked, 'READ-ME.md'), 'utf8')
    .matchAll(/^ {4}\/path\/to\/clipscript\/make-video\.sh (\S+) (\S+)$/gm)
  const outputs = await Promise.all([...commands].map(async ([, script, output]) => {
    const made = await tool('make-video.sh', [script!, output!], unpacked)
    expect(made.ok, made.output).toBe(true)
    return output
  }))
  expect(outputs).toEqual(['Best-goal-ever.mp4', 'Best-goal-ever-2.mp4'])
  expect(readdirSync(unpacked)).toEqual(expect.arrayContaining(outputs))
  expect(numbersIn(join(unpacked, outputs[0]!), '1920:1080:0:0'))
    .toEqual([...frames(100, 130), ...frames(31, 50)])
  expect(run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height',
    '-of', 'csv=p=0', join(unpacked, outputs[1]!)]).toString().trim()).toBe('1080,1920')
}, 60_000)

test('unzip, as people have it on Linux, keeps names in every language', async () => {
  const accented = addMedia(project, { ...recording, id: 'cafe', name: 'café à Noël.mkv' })
  const clip = { ...project.clips[1]!, id: 'greek', name: 'Γκολ στο 90', parts: [
    { ...newPart('cafe', 1, 2), effects: [] }], finish: project.clips[0]!.finish }
  const { blob } = await exportZip({ ...accented, clips: [clip] }, async (media) =>
    media.id === 'cafe' ? fromDisk(recording) : fromDisk(media), { includeRecording: true })
  const zip = join(folder.path, 'names.zip')
  writeFileSync(zip, new Uint8Array(await blob!.arrayBuffer()))
  const unpacked = join(folder.path, 'names')
  run('unzip', ['-q', zip, '-d', unpacked])
  expect(readdirSync(unpacked)).toEqual(expect.arrayContaining(
    ['café à Noël.mkv', 'Τραγούδι #1 100%.wav', 'Γκολ-στο-90.clj', 'project.json']))
  const { ok, output } = await tool('check.sh', [join(unpacked, 'Γκολ-στο-90.clj')])
  expect(ok, output).toBe(true)
}, 60_000)

test('a zip that someone unpacked and zipped again is still read', async () => {
  const { blob } = await exportZip(project, fromDisk, { includeRecording: false })
  const again = join(folder.path, 'again')
  mkdirSync(again)
  writeFileSync(join(again, 'first.zip'), new Uint8Array(await blob!.arrayBuffer()))
  const script = 'import sys, zipfile as z\n'
    + 'a = z.ZipFile("first.zip")\n'
    + 'with z.ZipFile("second.zip", "w", z.ZIP_DEFLATED) as b:\n'
    + '    for n in a.namelist(): b.writestr(n, a.read(n))\n'
  writeFileSync(join(again, 'rezip.py'), script)
  const { ok, output } = await tool('run-python.sh', [join(again, 'rezip.py')], again)
  expect(ok, output).toBe(true)
  const imported = await importZip(new Blob([readFileSync(join(again, 'second.zip'))]))
  expect(imported.missing.map((one) => one.media.name)).toEqual([recording.name])
  expect(imported.files.size).toBe(2)
  expect(imported.project.clips.map((clip) => clip.name)).toEqual(project.clips.map((c) => c.name))
}, 60_000)
