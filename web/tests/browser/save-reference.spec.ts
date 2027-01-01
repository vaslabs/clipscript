/** Videos saved in the browser are the ones that ./make-video.sh makes of the same clip. */
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Effect, Media } from '../../src/model/project.ts'
import { planClip } from '../../src/render/plan.ts'
import { makeRecording, numbersIn, run, soundIn } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { badge, match, mine, text, track } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { type Case, cut, FONT_FILES, makeVideo, projectOf } from './rendering.ts'
import { factsOf, framesAlike, levelOf, makeMoving, openSaving, pathsIn, saveTo, shiftOf } from './saving.ts'

const folder = temporaryFolder()
const media: Media[] = [
  { ...match, id: 'numbers', name: 'numbers.mkv', duration: 8 },
  { ...match, id: 'moving', name: 'moving.mp4', duration: 8 },
  { ...match, id: 'tv', name: 'tv.mp4', duration: 8, width: 1280, height: 720, fps: [30000, 1001] },
  { ...match, id: 'odd', name: 'odd.mp4', duration: 4, width: 853, height: 481, fps: [30, 1] },
  { ...match, id: 'phone', name: 'phone.mp4', duration: 4, width: 720, height: 1280, fps: [30, 1] },
  { ...track, id: 'music', name: 'music.wav', duration: 30 },
  { ...badge, id: 'logo', name: 'logo.png' },
  { ...mine, id: 'own', name: 'Δικό μου.ttf' },
]
const files = pathsIn(folder.path, media)
test.beforeAll(() => {
  test.setTimeout(120_000)
  folder.make()
  makeRecording(files['numbers.mkv']!, 8)
  makeMoving(files['moving.mp4']!, 8, '60', '1920x1080')
  makeMoving(files['tv.mp4']!, 8, '30000/1001', '1280x720')
  makeMoving(files['odd.mp4']!, 4, '30', '853x481', 'yuv444p')
  // Phones store upright pictures lying down, and say how to turn them.
  makeMoving(files['lying.mp4'] = join(folder.path, 'lying.mp4'), 4, '30', '1280x720')
  run('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', files['lying.mp4'], '-c', 'copy', files['phone.mp4']!])
  delete files['lying.mp4']
  copyFileSync(FONT_FILES.classic, files['Δικό μου.ttf']!)
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*(300*t+25*t*t))':s=44100:d=30", files['music.wav']!])
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=1', '-frames:v', '1', files['logo.png']!])
})
test.afterAll(() => folder.remove())

type Compared = Case & {
  /** Where the numbers are in the finished picture, if they can be read. The sound is a steady tone. */
  numbers?: string
  /** SSIM is only compared outside of a tape's time, as the look is only similar. */
  similar?: true
  /** Slow motion is stretched by other means, so waves don't match one by one. */
  stretched?: true
}
const crop = (left: number, top: number, width: number, height: number, id = 'k'): Effect =>
  ({ id, type: 'crop', left, top, width, height })
const CASES: Compared[] = [
  { name: 'cuts', numbers: '1920:1080:0:0',
    parts: [cut('numbers', 1, 2.5), cut('numbers', 0.517, 1.733), cut('numbers', 6, 7.95)] },
  { name: 'part-slow', stretched: true, numbers: '1920:1080:0:0', parts: [
    cut('numbers', 1, 3, [{ id: 's', type: 'slow', factor: 0.5, range: { start: 1.7, end: 2.4 } }]),
    cut('numbers', 5, 5.5)] },
  { name: 'part-zoom', stretched: true, parts: [cut('moving', 1, 4, [
    { id: 's', type: 'slow', factor: 0.4, range: { start: 2, end: 2.5 } },
    { id: 'z', type: 'zoom', amount: 2, position: 'right', range: { start: 2.2, end: 3.1 } },
    text('t', 'Skill issue', { range: { start: 2.3, end: 3.5 } })])] },
  { name: 'fonts', parts: [cut('moving', 1, 2.5, [
    text('a', 'ΓΚΟΛ! Skill issue', { font: 'narrow', position: 'top', animation: 'none' }),
    text('b', 'Τι απόκρουση', { font: 'comic', position: 'center', animation: 'none', color: '#ffd400' })]),
  cut('moving', 4, 5.5, [text('c', 'Γιάννης Ώρα', { font: 'classic', position: 'top', animation: 'typewriter' }),
    text('d', 'ΓΚΟΛ 2-1', { font: 'retro', animation: 'none', size: 'big' })])] },
  { name: 'own-font', parts: [cut('moving', 1, 2.5, [
    text('a', 'ΓΚΟΛ! Skill issue', { font: 'own', position: 'top', animation: 'none' })])] },
  { name: 'rates', parts: [cut('tv', 1, 3), cut('moving', 2, 4), cut('tv', 5, 6.5)] },
  { name: 'reel', stretched: true, parts: [
    cut('moving', 1, 3, [text('t', 'Skill issue', { range: { start: 1.5, end: 2.8 }, color: '#ffd400' })]),
    cut('moving', 4, 5, [{ id: 's', type: 'slow', factor: 0.5 }, { id: 'z', type: 'zoom', amount: 2, position: 'right' }]),
  ], finish: [{ id: 'v', type: 'vertical', fit: 'blur' }, { id: 'm', type: 'music', mediaId: 'music', volume: 0.5 },
    { id: 'f', type: 'fade-out', length: 1 }] },
  { name: 'marks', parts: [
    cut('moving', 2, 4, [{ id: 'q', type: 'mute' }, { id: 'b', type: 'black-and-white' }]),
    cut('tv', 2, 4, [{ id: 'u', type: 'volume', amount: 1.5 },
      { id: 'k', type: 'shake', range: { start: 2.5, end: 3.2 }, strength: 0.03 }]),
  ], finish: [{ id: 'v', type: 'vertical', fit: 'center' }, { id: 'l', type: 'logo', mediaId: 'logo', size: 0.15, position: 'top-right' }] },
  { name: 'part-looks', stretched: true, parts: [cut('moving', 1, 4, [
    { id: 's', type: 'slow', factor: 0.5, range: { start: 1.4, end: 1.9 } },
    { id: 'b', type: 'black-and-white', range: { start: 1.7, end: 2.3 } },
    { id: 'c', type: 'black-and-white', range: { start: 3.1, end: 3.6 } },
    { id: 'u', type: 'volume', amount: 2, range: { start: 1.7, end: 2.6 } }])] },
  { name: 'part-mute', parts: [cut('moving', 1, 3, [{ id: 'q', type: 'mute', range: { start: 1.5, end: 2.2 } }]),
    cut('moving', 4, 6)], finish: [{ id: 'm', type: 'music', mediaId: 'music', volume: 0.4 },
    { id: 'r', type: 'mute', range: { start: 2.5, end: 3 } }] },
  { name: 'part-tape', similar: true, parts: [cut('moving', 1, 4, [
    { id: 'z', type: 'zoom', amount: 1.5, position: 'left', range: { start: 1.5, end: 2.5 } },
    { id: 'k', type: 'shake', range: { start: 2, end: 2.6 }, strength: 0.03 },
    { id: 'v', type: 'vhs', strength: 0.5, range: { start: 1.8, end: 3 } }])] },
  { name: 'crop', parts: [cut('moving', 1, 3, [crop(0.25, 0.1, 0.5, 0.8)])] },
  { name: 'crop-more', parts: [cut('moving', 1, 3, [crop(0.3333, 0, 0.3333, 0.96),
    { id: 'z', type: 'zoom', amount: 1.7, position: 'left', range: { start: 1.5, end: 2.5 } }, text('t', 'Ho')]),
  cut('moving', 4, 5, [{ id: 's', type: 'slow', factor: 0.5 }, crop(0.05, 0.02, 0.3333, 0.96)])], stretched: true },
  { name: 'crop-shapes', parts: [cut('moving', 1, 2, [crop(0.1, 0.2, 0.45, 0.55)]), cut('moving', 2, 3),
    cut('tv', 1, 2, [crop(0.5, 0, 0.2, 1)])], finish: [text('t', 'Skill issue')] },
  { name: 'crop-vertical', parts: [cut('moving', 1, 2, [crop(0.1, 0, 0.6, 0.9), { id: 'v', type: 'vertical', fit: 'blur' }]),
    cut('moving', 2, 3, [crop(0.4, 0.1, 0.6, 0.9), { id: 'w', type: 'vertical', fit: 'left' }, text('t', 'Hi')])] },
  { name: 'crop-clip', parts: [cut('moving', 1, 2, [{ id: 'v', type: 'vertical', fit: 'center' }]), cut('tv', 2, 3)],
    finish: [crop(0, 0.25, 1, 0.5), crop(0.1, 0.1, 0.8, 0.7, 'l')] },
  { name: 'crop-again', parts: [cut('moving', 1, 2, [{ id: 'v', type: 'vertical', fit: 'blur' }, text('t', 'Hi')]),
    cut('moving', 2, 3, [{ id: 'w', type: 'vertical', fit: 'left' }])],
  finish: [crop(0.1, 0.2, 0.8, 0.5), { id: 'x', type: 'vertical', fit: 'blur' }] },
  { name: 'crop-odd', parts: [cut('odd', 1, 2, [crop(0.25, 0.1, 0.5, 0.8)])] },
  { name: 'crop-phone', parts: [cut('phone', 1, 2, [crop(0.1, 0.5, 0.8, 0.25)])] },
  { name: 'crop-small', parts: [cut('tv', 1, 2, [crop(0.7, 0.7, 0.05, 0.09)])] },
  { name: 'tape', similar: true, parts: [cut('moving', 1, 4)], finish: [{ id: 'v', type: 'vhs', strength: 0.5 }] },
]

for (const one of CASES) {
  test(`${one.name}: the same frames, length and sound`, async ({ page }) => {
    test.setTimeout(180_000)
    await openSaving(page, files, projectOf(one, media))
    const here = join(folder.path, `${one.name}-saved.mp4`)
    await saveTo(page, here)
    const there = await makeVideo(folder.path, one, media)
    const [ours, theirs] = [factsOf(here), factsOf(there)]
    for (const fact of ['width', 'height', 'r_frame_rate', 'nb_read_frames', 'pix_fmt', 'codec_name'])
      expect(ours.video[fact], fact).toBe(theirs.video[fact])
    expect(Boolean(ours.audio)).toBe(Boolean(theirs.audio))
    expect(Math.abs(ours.length - theirs.length)).toBeLessThanOrEqual(0.03)
    expect(Math.abs(Number(ours.audio!['duration']) - Number(theirs.audio!['duration']))).toBeLessThanOrEqual(0.03)
    if (one.numbers) expect(numbersIn(here, one.numbers)).toEqual(numbersIn(there, one.numbers))

    const alike = framesAlike(here, there)
    expect(alike).toHaveLength(Number(ours.video['nb_read_frames']))
    const [y, all] = [Math.min(...alike.map((frame) => frame.y)), Math.min(...alike.map((frame) => frame.all))]
    const worst = alike.findIndex((frame) => frame.y === y)

    const [sound, wanted] = [soundIn(here), soundIn(there)]
    const length = Math.min(sound.left.length, wanted.left.length)
    const levels: string[] = []
    for (let from = 0; from + 24_000 <= length; from += 24_000) {
      for (const side of ['left', 'right'] as const) {
        const [a, b] = [levelOf(sound[side], from, from + 24_000), levelOf(wanted[side], from, from + 24_000)]
        if (Math.max(a, b) > 0.003) levels.push((20 * Math.log10(a / b)).toFixed(1))
      }
    }
    const loudest = Math.max(...levels.map((level) => Math.abs(Number(level))))
    const shifts = one.stretched ? [] : [0.1, 0.5, 0.85].map((share) => {
      const from = Math.floor(length * share)
      return levelOf(wanted.left, from, from + 8000) > 0.003 ? shiftOf(wanted.left, sound.left, from, 8000, one.numbers ? 50 : 1500) : 0
    })
    console.log(`${one.name}: ${alike.length} frames, SSIM at least ${y} (${all} with colors) at frame ${worst}, `
      + `length ${ours.length} and ${theirs.length}, sound at most ${loudest} dB apart and ${shifts.join()} samples off`)
    const plan = planClip(projectOf(one, media), 'c')
    const clean = alike.filter((_, n) => !plan.frameAt(n).steps.some(({ type }) => type === 'vhs'))
    if (one.name === 'part-tape') {
      expect(alike.length - clean.length).toBe(72)
      expect(Math.min(...clean.map((frame) => frame.all))).toBeGreaterThanOrEqual(0.95)
    }
    if (!one.similar) expect(all).toBeGreaterThanOrEqual(0.95)
    if (!one.similar) expect(y).toBeGreaterThanOrEqual(0.95)
    expect(loudest).toBeLessThan(1)
    for (const shift of shifts) expect(Math.abs(shift)).toBeLessThanOrEqual(48)
  })
}
