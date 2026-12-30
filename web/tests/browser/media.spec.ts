import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { BEEP_AT, TONE, makeRecording, measureTone, numbersIn, run, soundIn } from '../media.ts'
import { expect, numberIn, open, seek, test } from './fixtures.ts'

let folder: string
let recording: string

test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-'))
  recording = join(folder, 'recording.mkv')
  makeRecording(recording, 6)
})
test.afterAll(() => rmSync(folder, { recursive: true, force: true }))

const SHOWN = `1920:1080:0:0`
/** Where a landscape picture lands in a 1080x1920 one. */
const FITTED = `1080:608:0:656`

/** The command line refuses cuts that end after the length ffprobe reports. */
const reported = (path: string) =>
  Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]))

test('the generated recording is what the other tests expect', () => {
  expect(numbersIn(recording, SHOWN)).toEqual(Array.from({ length: 360 }, (_, n) => n))
})

test('the recording plays with sound and can be moved through', async ({ page }) => {
  await open(page, recording)
  await page.locator('video').click()
  const heard = await page.locator('video').evaluate(async (element) => {
    const video = element as HTMLVideoElement
    const context = new AudioContext()
    const analyser = new AnalyserNode(context, { fftSize: 8192, smoothingTimeConstant: 0 })
    context.createMediaElementSource(video).connect(analyser).connect(context.destination)
    await context.resume()
    await video.play()
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const bins = new Float32Array(analyser.frequencyBinCount)
    analyser.getFloatFrequencyData(bins)
    video.pause()
    const loudest = bins.indexOf(Math.max(...bins))
    return {
      time: video.currentTime,
      pitch: (loudest * context.sampleRate) / analyser.fftSize,
      loudness: bins[loudest]!,
    }
  })
  expect(heard.time).toBeGreaterThan(0.5)
  expect(Math.abs(heard.pitch - TONE.left)).toBeLessThan(8)
  expect(heard.loudness).toBeGreaterThan(-30)

  for (const frame of [90, 300, 7]) {
    await seek(page, (frame + 0.5) / 60)
    await expect.poll(() => numberIn(page, 'video')).toBe(frame)
  }
})

test('the length is the picture\'s, and never more than ffprobe reports', async ({ page }) => {
  const silent = join(folder, 'silent.mkv')
  const longSound = join(folder, 'long-sound.mp4')
  run('ffmpeg', ['-v', 'error', '-y', '-i', recording, '-an', '-c', 'copy', silent])
  run('ffmpeg', ['-v', 'error', '-y', '-i', recording, '-af', 'apad=pad_dur=2', '-c:v', 'copy', longSound])
  for (const [path, sound] of [
    [recording, 'with sound'],
    [silent, 'no sound'],
    [longSound, 'with sound'],
  ] as const) {
    await open(page, path)
    const text = await page.getByRole('status').textContent()
    const [, length, rest] = /second, ([\d.]+) s, (.*)$/.exec(text!)!
    console.log(`length ${length} s; ffprobe reports ${reported(path)} s`)
    expect(rest).toBe(sound)
    expect(Number(length)).toBeLessThanOrEqual(reported(path))
    expect(Math.abs(Number(length) - 6)).toBeLessThanOrEqual(0.002)
  }
})

test('the frame asked for is the frame that comes out', async ({ page }) => {
  await open(page, recording)
  const read: Record<number, number> = {}
  // Recordings store times in whole milliseconds, so neighbours are the ones likely to be confused.
  for (const frame of [90, 89, 91, 0, 1, 2, 250, 251, 358, 359]) {
    await page.getByLabel('Frame').fill(String(frame))
    await page.getByRole('button', { name: 'Read frame' }).click()
    await expect(page.getByRole('status')).toHaveText(`Frame ${frame}`)
    read[frame] = await numberIn(page, 'canvas')
  }
  console.log(`frame 90 was asked for and frame ${read[90]} came out`)
  expect(read).toEqual(Object.fromEntries(Object.keys(read).map((n) => [n, Number(n)])))
})

test('a 3-second video is written with the right frames and sound', async ({ page }) => {
  const encoder: string[] = []
  page.on('request', (request) => {
    if (/aac/i.test(request.url())) encoder.push(request.url())
  })
  await open(page, recording)
  expect(encoder, 'the sound encoder loads only when a video is written').toEqual([])

  const started = Date.now()
  await page.getByRole('button', { name: 'Write test video' }).click()
  const link = page.getByRole('link', { name: 'Save the test video' })
  await expect(link).toBeVisible({ timeout: 60_000 })
  const took = Date.now() - started
  expect(encoder.length).toBeGreaterThan(0)
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
  const written = join(folder, 'written.mp4')
  await download.saveAs(written)

  const facts = JSON.parse(
    run('ffprobe', [
      ...['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', written],
    ]).toString(),
  )
  const [video, audio] = facts.streams
  console.log(
    `written in ${took} ms: ${video.codec_name} ${video.width}x${video.height} ` +
      `${video.pix_fmt} ${video.color_range} ${video.color_space} ` +
      `${video.r_frame_rate} fps, ${video.nb_read_frames} frames, starts ${video.start_time}, ` +
      `lasts ${video.duration}; ${audio.codec_name} ${audio.sample_rate} Hz ${audio.channels} channels, ` +
      `starts ${audio.start_time}, lasts ${audio.duration}; file ${facts.format.duration} s, ` +
      `${facts.format.size} bytes`,
  )
  expect(facts.streams).toHaveLength(2)
  expect(video).toMatchObject({
    codec_name: 'h264',
    width: 1080,
    height: 1920,
    r_frame_rate: '60/1',
    avg_frame_rate: '60/1',
    nb_read_frames: '180',
  })
  expect(audio).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 })
  for (const length of [facts.format.duration, video.duration, audio.duration])
    expect(Math.abs(Number(length) - 3)).toBeLessThanOrEqual(0.03)

  // The test video starts at frame 90 of the recording.
  expect(numbersIn(written, FITTED)).toEqual(Array.from({ length: 180 }, (_, n) => 90 + n))
  const times = run('ffprobe', [
    ...['-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', written],
  ])
    .toString()
    .trim()
    .split('\n')
    .map((line) => parseFloat(line))
  for (const [n, time] of times.entries()) expect(time).toBeCloseTo(n / 60, 3)

  // A clean tone from the first moment to the last: any gap or click shows up in `rest`.
  const { left, right } = soundIn(written)
  // The AAC encoder itself needs a moment when sound begins mid-tone, hence the first limit.
  for (const [from, to, limit] of [
    [0, 4800, 0.04],
    [4800, 139_200, 0.01],
    [139_200, 144_000, 0.01],
  ] as const) {
    const tone = measureTone(left.subarray(from, to), TONE.left)
    console.log(`tone from ${from / 48000} to ${to / 48000} s: level ${tone.level}, rest ${tone.rest}`)
    expect(Math.abs(tone.level - TONE.level)).toBeLessThan(0.02)
    expect(tone.rest).toBeLessThan(limit)
  }
  // The right channel's tone starts on frame 120, which is half a second into the test video.
  const beep = right.findIndex((value) => Math.abs(value) > TONE.level / 2) / 48000
  const expected = BEEP_AT - 90 / 60
  console.log(`the beep starts ${((beep - expected) * 1000).toFixed(2)} ms from its frame`)
  expect(Math.abs(beep - expected)).toBeLessThan(0.005)
  expect(measureTone(right.subarray(26_400, 139_200), TONE.right).level).toBeCloseTo(TONE.level, 1)

  // Chrome must be able to open what it wrote.
  await page.getByLabel('Open a recording').setInputFiles(written)
  await expect(page.getByRole('status')).toHaveText('Ready: 1080 × 1920, 60 frames a second, 3 s, with sound')
})

/** Files whose picture or sound doesn't start at 0, made without encoding again. */
const shifted: Record<string, string[]> = {
  'late-picture.mkv': ['-itsoffset', '0.05', '-i', 'IN', '-i', 'IN', '-map', '0:v', '-map', '1:a'],
  'late-picture.mp4': ['-itsoffset', '0.05', '-i', 'IN', '-i', 'IN', '-map', '0:v', '-map', '1:a'],
  'late-sound.mkv': ['-itsoffset', '0.5', '-i', 'IN', '-i', 'IN', '-map', '1:v', '-map', '0:a'],
  'from-5-s.mkv': ['-i', 'IN', '-output_ts_offset', '5'],
  'from-5-s.mp4': ['-i', 'IN', '-output_ts_offset', '5'],
}
for (const [name, args] of Object.entries(shifted)) {
  test(`time 0 is that of the command line: ${name}`, async ({ page }) => {
    const path = join(folder, name)
    run('ffmpeg', ['-v', 'error', '-y', ...args.map((one) => one === 'IN' ? recording : one),
      '-c', 'copy', path])
    writeFileSync(join(folder, `${name}.clj`), `(def rec-1 (video "${name}"))
      (join (-> rec-1 (cut [00:01 00:01.1])) (-> rec-1 (cut [00:00 00:00.6])))`)
    const made = join(folder, `${name}-made.mp4`)
    run(join(import.meta.dirname, '../../../make-video.sh'), [join(folder, `${name}.clj`), made])
    const shown = numbersIn(made, SHOWN)
    expect(shown).toHaveLength(42)

    await open(page, path)
    const offset = Number(await page.locator('video').getAttribute('data-offset'))
    for (const [i, frame] of [60, 61, 62, 63, 64, 65, 0, 1, 2, 3, 4, 5].entries()) {
      await page.getByLabel('Frame').fill(String(frame))
      await page.getByRole('button', { name: 'Read frame' }).click()
      await expect(page.getByRole('status')).toHaveText(`Frame ${frame}`)
      expect(await numberIn(page, 'canvas'), `frame ${frame}`).toBe(shown[i])
      // Chrome's player can't go to a moment before all tracks have started.
      if (frame < 60) continue
      await seek(page, offset + (frame + 0.5) / 60)
      await expect.poll(() => numberIn(page, 'video')).toBe(shown[i])
    }

    const length = Number(/second, ([\d.]+) s/.exec(await readFacts(page, path))![1])
    const [start, long] = run('ffprobe', ['-v', 'error', '-show_entries', 'format=start_time,duration',
      '-of', 'csv=p=0', path]).toString().split(',').map(Number)
    // For MKV ffprobe says when the file ends, and for MP4 how long it is.
    const reportedLength = name.endsWith('.mkv') ? long! - start! : long!
    expect(length).toBeLessThanOrEqual(reportedLength + 0.0005)
    expect(length).toBeGreaterThan(5.9)
    expect(length).toBeLessThan(6.1)

    // The beep belongs to recording frame 120 or, where the sound is late, comes that much later.
    await page.getByLabel('Frame').fill('90')
    await page.getByRole('button', { name: 'Write test video' }).click()
    const link = page.getByRole('link', { name: 'Save the test video' })
    await expect(link).toBeVisible({ timeout: 30_000 })
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
    const written = join(folder, `${name}-written.mp4`)
    await download.saveAs(written)
    const { left, right } = soundIn(written)
    expect(measureTone(left.subarray(4800, 139_200), TONE.left).level).toBeCloseTo(TONE.level, 1)
    const beep = right.findIndex((value) => Math.abs(value) > TONE.level / 2) / 48000
    const late = name.startsWith('late-sound') ? 0.5 : 0
    const from = name === 'from-5-s.mp4' ? 0.021 : 0
    expect(Math.abs(beep - (BEEP_AT + late + from - 1.5))).toBeLessThan(0.006)
  })
}

async function readFacts(page: Page, path: string): Promise<string> {
  await open(page, path)
  return (await page.getByRole('status').textContent())!
}

test('there is nothing after the last frame, even if the file stops early', async ({ page }) => {
  const damaged = join(folder, 'damaged.mkv')
  const whole = readFileSync(recording)
  writeFileSync(damaged, whole.subarray(0, Math.floor(whole.length * 0.6)))
  const inDamaged = Number(run('ffprobe', ['-v', 'quiet', '-count_frames', '-select_streams', 'v',
    '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', damaged]).toString().trim().split(',')[0])
  expect(inDamaged).toBeLessThan(300)
  for (const [path, count] of [[recording, 360], [damaged, inDamaged]] as const) {
    const facts = await readFacts(page, path)
    expect(Number(/second, ([\d.]+) s/.exec(facts)![1])).toBeCloseTo(count / 60, 1)
    for (const [frame, there] of [[count - 1, true], [count, false], [count + 60, false]] as const) {
      await page.getByLabel('Frame').fill(String(frame))
      await page.getByRole('button', { name: 'Read frame' }).click()
      await expect(page.getByRole('status'))
        .toHaveText(there ? `Frame ${frame}` : "The frame couldn't be read.")
      if (there) expect(await numberIn(page, 'canvas')).toBe(frame)
    }
    // The whole recording ends at 6 s, so this test video would need frames it doesn't have.
    await page.getByLabel('Frame').fill(String(count - 60))
    await page.getByRole('button', { name: 'Write test video' }).click()
    await expect(page.getByRole('status')).toHaveText("The test video couldn't be written.")
  }
})

test('a recording whose sound can\'t be decoded opens without it', async ({ page }) => {
  const path = join(folder, 'ac3.mkv')
  run('ffmpeg', ['-v', 'error', '-y', '-i', recording, '-c:v', 'copy', '-c:a', 'ac3', path])
  expect(await readFacts(page, path)).toMatch(/with sound this browser can't play$/)
  await page.getByRole('button', { name: 'Read frame' }).click()
  await expect(page.getByRole('status')).toHaveText('Frame 90')
  expect(await numberIn(page, 'canvas')).toBe(90)
})

test('a file that can\'t be opened is refused with the reason', async ({ page, trouble }) => {
  const make = (name: string, args: string[]) => {
    const path = join(folder, name)
    run('ffmpeg', ['-v', 'error', '-y', '-i', recording, ...args, path])
    return path
  }
  const cut = join(folder, 'cut.mp4')
  const mp4 = readFileSync(make('whole.mp4', ['-c', 'copy']))
  writeFileSync(cut, mp4.subarray(0, mp4.length / 2))
  const start = join(folder, 'start.mkv')
  writeFileSync(start, readFileSync(recording).subarray(0, 300))
  const empty = join(folder, 'empty.mkv')
  writeFileSync(empty, '')
  const notes = join(folder, 'notes.mkv')
  writeFileSync(notes, 'not a video')
  await page.goto('./proof.html')
  for (const [path, reason] of [
    [empty, 'empty'], [notes, 'not-a-video'], [make('sound.m4a', ['-vn', '-c', 'copy']), 'not-a-video'],
    [cut, 'damaged'], [start, 'damaged'],
    [make('old.mkv', ['-an', '-t', '1', '-c:v', 'mpeg2video']), 'picture-format'],
  ] as const) {
    await page.getByLabel('Open a recording').setInputFiles(path)
    await expect(page.getByRole('status'), path).toHaveText(`Can't open this file: ${reason}`)
    await expect(page.getByRole('button', { name: 'Write test video' })).toBeDisabled()
  }
  // The player says so too, in its own words. Nothing else may go wrong.
  const expected = /blob:|ERR_REQUEST_RANGE_NOT_SATISFIABLE/
  expect(trouble.errors.filter((one) => !expected.test(one))).toEqual([])
  trouble.errors.length = 0
})
