/** Compares the sound made in Chrome with that of ./make-video.sh, from real files. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Effect, Media, Part } from '../../src/model/project.ts'
import { planClip } from '../../src/render/plan.ts'
import { measureTone, run, soundIn } from '../media.ts'
import { temporaryFolder } from '../reference/command-line.ts'
import { match, track } from '../unit/samples.ts'
import { expect, test } from './fixtures.ts'
import { type Case, cut, makeVideo, openStudio, projectOf, type Studio } from './rendering.ts'

const folder = temporaryFolder()
const recording = { ...match, width: 320, height: 180, fps: [30, 1] as [number, number], duration: 8 }
const media: Media[] = [
  { ...recording, id: 'stereo', name: 'stereo.mkv' },
  { ...recording, id: 'mono', name: 'mono.mp4' },
  { ...recording, id: 'silent', name: 'silent.mp4', hasAudio: false },
  { ...track, id: 'wav', name: 'wav.wav', duration: 6 },
  { ...track, id: 'mp3', name: 'mp3.mp3', duration: 6 },
]
const files = Object.fromEntries(media.map(({ name }) => [name, join(folder.path, name)]))
/** Pulses twice a second, so that a wrong moment shows as a wrong level. */
const pulse = (pitch: number, level: number) => `${level}*sin(2*PI*${pitch}*t)*(0.4+0.6*lt(mod(t\\,0.5)\\,0.25))`

test.beforeAll(() => {
  folder.make()
  const picture = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8']
  const make = (name: string, expression: string, rate: number, args: string[], before: string[] = []) =>
    run('ffmpeg', ['-v', 'error', '-y', ...before,
      '-f', 'lavfi', '-i', `aevalsrc=${expression}:s=${rate}:d=${before.length ? 8 : 6}`, ...args, files[name]!])
  const coded = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k']
  make('stereo.mkv', `${pulse(440, 0.5)}|${pulse(660, 0.3)}`, 48000, coded, picture)
  make('mono.mp4', pulse(300, 0.6), 44100, coded, picture)
  run('ffmpeg', ['-v', 'error', '-y', ...picture, ...coded, files['silent.mp4']!])
  make('wav.wav', pulse(200, 0.8), 44100, [])
  make('mp3.mp3', `${pulse(250, 0.9)}|${pulse(350, 0.9)}`, 48000, ['-b:a', '192k'])
})
test.afterAll(() => folder.remove())

const music = (mediaId: string, volume: number): Effect => ({ id: `m${mediaId}`, type: 'music', mediaId, volume })
const mute: Effect = { id: 'q', type: 'mute' }
const slow = (factor: number): Effect => ({ id: 's', type: 'slow', factor })
const volume = (amount: number): Effect => ({ id: 'v', type: 'volume', amount })
const partMute = (start: number, end: number): Effect => ({ ...mute, range: { start, end } } as Effect)
const partVolume = (amount: number, start: number, end: number): Effect =>
  ({ ...volume(amount), range: { start, end } } as Effect)
const fade: Effect = { id: 'f', type: 'fade-out', length: 1.5 }

// Not here: a mono cut joined with a stereo one. Then the command line makes the mono cut 3 dB
// quieter, which is ffmpeg's habit and not wanted: mono should go to both sides in full.
const cases: Case[] = [
  { name: 'mono', parts: [cut('mono', 2.3, 4), cut('mono', 5, 6)] },
  { name: 'mono-music', parts: [cut('mono', 2.3, 4)], finish: [music('wav', 0.5)] },
  { name: 'plain', parts: [cut('stereo', 1.1, 3), cut('silent', 1, 2), cut('stereo', 6, 8)] },
  { name: 'slow', parts: [cut('stereo', 1, 3, [slow(0.5)])] },
  { name: 'slow-part', parts: [cut('stereo', 1, 4, [{ ...slow(0.5), range: { start: 2, end: 3 } } as Effect])] },
  { name: 'slower', parts: [cut('mono', 1, 2, [slow(0.3)])] },
  { name: 'music', parts: [cut('stereo', 1, 4)], finish: [music('wav', 0.5)] },
  { name: 'music-loud', parts: [cut('stereo', 1, 4, [volume(2)])], finish: [music('mp3', 1)] },
  { name: 'music-silence', parts: [cut('silent', 0, 8)], finish: [music('mp3', 0.7)] },
  { name: 'mute-music', parts: [cut('stereo', 1, 4)], finish: [mute, music('wav', 0.5)] },
  { name: 'part-music', parts: [cut('stereo', 1, 4, [mute, music('mp3', 0.4)]), cut('stereo', 1, 2)] },
  { name: 'volume', parts: [cut('stereo', 1, 4, [volume(0.4)]), cut('stereo', 1, 4, [volume(5)])] },
  { name: 'part-mute', parts: [cut('stereo', 1, 4, [partMute(2.013, 3.127)]), cut('mono', 1, 3, [partMute(1, 1.7)])] },
  { name: 'part-volume', parts: [cut('stereo', 1, 4, [partVolume(0.3, 1.52, 2.11), partVolume(5, 2.607, 3.4)])] },
  { name: 'slow-part-mute', parts: [cut('stereo', 1, 4, [{ ...slow(0.5), range: { start: 1.5, end: 2 } } as Effect,
    partMute(2.5, 3), partVolume(3, 3.2, 3.8)])] },
  { name: 'part-mute-music', parts: [cut('stereo', 1, 4)],
    finish: [partMute(0.5, 1.8), music('wav', 0.5), { ...partMute(2.1, 2.6), id: 'r' } as Effect] },
  { name: 'part-mute-silent', parts: [cut('silent', 1, 3, [partMute(2, 3), partVolume(3, 1, 2)]), cut('stereo', 1, 2)] },
  { name: 'fade', parts: [cut('stereo', 1, 4)], finish: [music('wav', 0.5), fade] },
]

/** Both sides of a made video. Unlike soundIn, mono is heard in full on both. */
function heard(path: string) {
  const channels = run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries',
    'stream=channels', '-of', 'csv=p=0', path]).toString().trim()
  if (channels !== '1') return soundIn(path)
  const stereo = join(folder.path, 'both-sides.wav')
  run('ffmpeg', ['-v', 'error', '-y', '-i', path, '-vn', '-af', 'pan=stereo|c0=c0|c1=c0', '-c:a', 'pcm_f32le', stereo])
  return soundIn(stereo)
}

const peak = (side: Float32Array) => side.reduce((most, one) => Math.max(most, Math.abs(one)), 0)
function levels(side: Float32Array, size = 2400): number[] {
  return Array.from({ length: Math.floor(side.length / size) }, (_, i) =>
    Math.sqrt(side.subarray(i * size, (i + 1) * size).reduce((sum, one) => sum + one * one, 0) / size))
}

test('the sound is as loud, as long and as high as from the command line', async ({ page }) => {
  test.setTimeout(120_000)
  await openStudio(page, files)
  const problems: string[] = []
  for (const one of cases) {
    const made = await makeVideo(folder.path, one, media)
    const project = projectOf(one, media)
    const { duration } = planClip(project, 'c')
    const ours = await page.evaluate(async (given) => {
      const { studio } = globalThis as unknown as { studio: Studio }
      type Reader = (start: number, end: number) => ReturnType<Awaited<ReturnType<Studio['openMusic']>>>
      const readers = new Map<string, Reader>()
      for (const { id, name, kind } of given.media) {
        const blob = await (await fetch(`./${name}`)).blob()
        if (kind === 'music') readers.set(id, await studio.openMusic(blob))
        else {
          const file = await studio.Recording.open(blob)
          readers.set(id, async (start, end) => studio.stereoOf(await file.sound(start, end)))
        }
      }
      const plan = studio.planClip(given, 'c')
      const read = (id: string, start: number, end: number) => readers.get(id)!(start, end)
      const started = performance.now()
      const whole = await studio.prepareSound(plan, read).read(0, plan.duration)
      const spent = performance.now() - started
      const stretch = await studio.prepareSound(plan, read).read(0.777, 1.5)
      const offset = Math.round(0.777 * 48000)
      const off = stretch.left.reduce((most, value, k) => Math.max(most, Math.abs(value - whole.left[offset + k]!)), 0)
      return { left: Array.from(whole.left), right: Array.from(whole.right), off, spent }
    }, project)
    const [left, right] = [Float32Array.from(ours.left), Float32Array.from(ours.right)]
    const theirs = heard(made)
    // Slow motion may move a pulse by some milliseconds, so it is compared over longer stretches.
    const size = one.name.startsWith('slow') ? 24000 : 2400
    let worst = 0
    for (const [mine, python] of [[left, theirs.left], [right, theirs.right]] as const) {
      const [a, b] = [levels(mine, size), levels(python, size)]
      a.forEach((level, k) => { worst = Math.max(worst, Math.abs(level - (b[k] ?? 0))) })
    }
    const highest = Math.max(peak(left), peak(right))
    console.log(`${one.name.padEnd(14)} ${duration.toFixed(2)} s in ${ours.spent.toFixed(0).padStart(4)} ms, largest `
      + `difference in level ${worst.toFixed(4)}, peak ${highest.toFixed(3)} (command line `
      + `${Math.max(peak(theirs.left), peak(theirs.right)).toFixed(3)}), stretch ${ours.off.toExponential(1)}`)
    expect.soft(left.length, one.name).toBe(Math.round(duration * 48000))
    if (worst > 0.05) problems.push(`${one.name}: level off by ${worst}`)
    if (highest > 0.9701) problems.push(`${one.name}: peak ${highest}`)
    if (ours.off > 1e-5) problems.push(`${one.name}: a stretch differs by ${ours.off}`)
    if (one.name === 'slow') {
      const tone = measureTone(left.subarray(30000, 34800), 440)
      console.log(`slow: 440 Hz at ${tone.level.toFixed(3)}, everything else ${tone.rest.toFixed(4)}`)
      expect.soft(tone.level).toBeGreaterThan(5 * tone.rest)
    }
  }
  expect(problems).toEqual([])
})

/** How far each sample is from where a pure tone would go after the two before it. */
function clicks(sound: Float32Array, pitch: number): number[] {
  const turn = 2 * Math.cos(2 * Math.PI * pitch / 48000)
  return Array.from(sound.subarray(2), (value, i) => Math.abs(value - turn * sound[i + 1]! + sound[i]!))
}

async function toneFrom(page: Page, path: string, parts: Part[]): Promise<Float32Array> {
  const tone: Media = { ...recording, id: 'tone', name: 'tone.mkv', fps: [60, 1], duration: 20 }
  await openStudio(page, { 'tone.mkv': path })
  return Float32Array.from(await page.evaluate(async (given) => {
    const { studio } = globalThis as unknown as { studio: Studio }
    const file = await studio.Recording.open(await (await fetch('./tone.mkv')).blob())
    const plan = studio.planClip(given, 'c')
    const read = async (_: string, start: number, end: number) =>
      studio.stereoOf(await file.sound(start, end))
    return Array.from((await studio.prepareSound(plan, read).read(0, plan.duration)).left)
  }, projectOf({ name: 'tone', parts }, [tone])))
}

for (const rate of [48000, 44100]) {
  test(`a long tone from an MKV at ${rate} Hz never jumps, also where one cut continues another`, async ({ page }) => {
    const path = join(folder.path, `tone-${rate}.mkv`)
    run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60:d=20',
      '-f', 'lavfi', '-i', `aevalsrc=0.5*sin(2*PI*440*t):s=${rate}:d=20`, '-c:v', 'libx264',
      '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', path])
    const parts = [cut('tone', 0.5, 11.25), cut('tone', 11.25, 13.1), cut('tone', 13.1, 19)]
    const tones = await toneFrom(page, path, parts)
    const jumps = clicks(tones, 440)
    const largest = Math.max(...jumps.reduce((most, one, i) => {
      most[Math.floor(i / 4800)] = Math.max(most[Math.floor(i / 4800)] ?? 0, one)
      return most
    }, [] as number[]))
    const at = jumps.flatMap((one, i) => one > 0.002 ? [(i / 48000).toFixed(3)] : [])
    console.log(`${rate} Hz: largest jump ${largest.toFixed(5)}`)
    expect(at).toEqual([])
    expect(measureTone(tones.subarray(0, 4800), 440).level).toBeCloseTo(0.5, 2)
  })
}

test('a real gap in the sound of an MKV stays silent, and does not move what follows', async ({ page }) => {
  const path = join(folder.path, 'gap.mkv')
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60:d=20',
    '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*440*t):s=48000:d=20', '-af', "aselect='not(between(t,5,5.5))'",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', path])
  const times = run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'packet=pts_time',
    '-of', 'csv=p=0', path]).toString().split('\n').map((line) => Number.parseFloat(line))
  const after = times.findIndex((time, i) => i > 0 && time - times[i - 1]! > 0.1)
  const [from, to] = [times[after - 1]! + 1024 / 48000 - 1, times[after]! - 1]
  const tone = await toneFrom(page, path, [cut('tone', 1, 15)])
  const silent = tone.subarray(Math.round((from + 0.001) * 48000), Math.round((to - 0.001) * 48000))
  expect(silent.length).toBeGreaterThan(20_000)
  expect(peak(silent)).toBe(0)
  const jumps = clicks(tone, 440)
    .flatMap((one, i) => one > 0.004 && Math.abs(i / 48000 - from) > 0.03 && Math.abs(i / 48000 - to) > 0.03 ? [i / 48000] : [])
  expect(jumps).toEqual([])
})

for (const [kind, codec] of [['mkv', 'aac'], ['mp4', 'aac'], ['mkv', 'libopus']] as const) {
  test(`sound read from in or after a gap is in its place: ${codec} in ${kind}`, async ({ page }) => {
    const path = join(folder.path, `gap-${codec}.${kind}`)
    // It gets higher all the time, so that each moment sounds different.
    run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60:d=12',
      '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*t*(200+20*t)):s=48000:d=12', '-af', "aselect='not(between(t,5,5.5))'",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', codec, '-b:a', '256k', path])
    await openStudio(page, { gap: path })
    const wrong = await page.evaluate(async () => {
      const { studio } = globalThis as unknown as { studio: Studio }
      const file = await studio.Recording.open(await (await fetch('./gap')).blob())
      const whole = studio.stereoOf(await file.sound(1, 11)).left
      /** Milliseconds that this is late, or null if it is something else. */
      const late = (part: Float32Array, start: number): number | null => {
        const at = Math.round((start - 1) * 48000)
        for (let shift = 0; shift <= 48; shift++) {
          for (const lag of [shift, -shift]) {
            let [off, all] = [0, 0]
            for (let i = 0; i < part.length; i += 7) {
              off += (part[i]! - (whole[at + i - lag] ?? 0)) ** 2
              all += part[i]! ** 2
            }
            if (all && off < 0.01 * all) return lag / 48
          }
        }
        return null
      }
      const found: string[] = []
      for (let start = 4.7; start < 6.2; start += 0.04) {
        const off = late(studio.stereoOf(await file.sound(start, start + 1)).left, start)
        if (off === null || Math.abs(off) > 0.6) found.push(`${start.toFixed(2)}: ${off}`)
      }
      // The preview and the saved video read files in pieces of 4 seconds, and one starts in the gap.
      for (const start of [1.1, 1.25, 1.4, 1.6, 1.8]) {
        const sound = studio.prepareSound({ duration: 6, sound: { hasSound: true, changes: [],
          parts: [{ mediaId: 'a', start, length: 6, duration: 6, changes: [] }] } },
          async (_, from, to) => studio.stereoOf(await file.sound(from, to)))
        const off = late((await sound.read(4, 6)).left, start + 4)
        if (off === null || Math.abs(off) > 0.6) found.push(`piece at ${start + 4}: ${off}`)
      }
      return found
    })
    expect(wrong).toEqual([])
  })
}

test('after many dropouts in a row, sound read from anywhere is where the file says', async ({ page }) => {
  const path = join(folder.path, 'dropouts.mkv')
  // 40 of 60 ms, a quarter of a second apart, in a tone that gets higher all the time.
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=20',
    '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*t*(200+20*t)):s=48000:d=20',
    '-af', "aselect='not(between(t,4,14)*lt(mod(t,0.25),0.06))'",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', path])
  const times = run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'frame=pts_time,nb_samples',
    '-of', 'csv=p=0', path]).toString().trim().split('\n').map((line) => line.split(',').map(Number))
  const raw = run('ffmpeg', ['-v', 'error', '-i', path, '-vn', '-ac', '1', '-f', 'f32le', '-'])
  const decoded = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
  // What ffmpeg decodes, at the times in the file. Those are in whole milliseconds, so pieces that
  // touch are put end to end, where all their times together say.
  const truth = new Float32Array(20 * 48000)
  let done = 0
  for (let i = 0; i < times.length;) {
    const starts: number[] = []
    let length = 0
    do {
      starts.push(times[i]![0]! * 48000 - length)
      length += times[i]![1]!
      i++
    } while (i < times.length && Math.abs(times[i]![0]! * 48000 - length - starts[0]!) < 96)
    const at = Math.round(starts.reduce((sum, one) => sum + one, 0) / starts.length)
    const skipped = Math.max(0, -at)
    truth.set(decoded.subarray(done + skipped, done + Math.min(length, truth.length - at)), at + skipped)
    done += length
  }
  expect(times.filter(([time], i) => i > 0 && time! - times[i - 1]![0]! > 0.04).length).toBeGreaterThan(30)
  const expected = join(folder.path, 'dropouts.raw')
  writeFileSync(expected, new Uint8Array(truth.buffer))
  await openStudio(page, { dropouts: path, expected })
  const result = await page.evaluate(async () => {
    const { studio } = globalThis as unknown as { studio: Studio }
    const file = await studio.Recording.open(await (await fetch('./dropouts')).blob())
    const right = new Float32Array(await (await fetch('./expected')).arrayBuffer())
    const wrong: string[] = []
    let [count, furthest] = [0, 0]
    for (let start = 3.5; start < 15; start += 0.037) {
      const { left } = studio.stereoOf(await file.sound(start, start + 0.7))
      const at = Math.round(start * 48000)
      let [best, lag] = [Infinity, 0]
      for (let shift = -72; shift <= 72; shift++) {
        let [off, all] = [0, 0]
        for (let i = 100; i < left.length - 100; i += 5) {
          off += (left[i]! - right[at + i - shift]!) ** 2
          all += right[at + i - shift]! ** 2
        }
        if (off / all < best) [best, lag] = [off / all, shift]
      }
      count++
      furthest = Math.max(furthest, Math.abs(lag / 48))
      if (best > 0.1 || Math.abs(lag) > 48) wrong.push(`${start.toFixed(2)}: ${lag} samples, ${best.toFixed(3)} left`)
    }
    return { wrong, count, furthest }
  })
  console.log(`dropouts: ${result.wrong.length} of ${result.count} starts wrong, at most ${result.furthest.toFixed(2)} ms off`)
  expect(result.wrong).toEqual([])
})
