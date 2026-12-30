import { execFileSync } from 'node:child_process'

/**
 * Test recordings in which every frame shows its own number, so a test can tell
 * exactly which frame it was given.
 *
 * The picture is a grid of 16 by 9 squares. Columns 2 to 13 are the number's twelve
 * binary digits, smallest first: white is 1. Rows 1 to 3 show the digits and rows 5
 * to 7 show them swapped, so a blend of two frames can't be mistaken for a third.
 */
export const GRID = { width: 16, height: 9 }
const DIGITS = 12
const DIGIT_ROW = 2
const SWAPPED_ROW = 6

/** Turns the brightness (0 to 255) of each square, row by row, into the frame's number. */
export function readNumber(squares: ArrayLike<number>): number {
  let number = 0
  for (let digit = 0; digit < DIGITS; digit++) {
    const plain = squares[DIGIT_ROW * GRID.width + digit + 2]!
    const swapped = squares[SWAPPED_ROW * GRID.width + digit + 2]!
    if (Math.max(plain, swapped) < 190 || Math.min(plain, swapped) > 65)
      throw new Error(`digit ${digit} is unreadable: ${plain} and ${swapped}`)
    if (plain > swapped) number += 2 ** digit
  }
  return number
}

/** The left channel is a 440 Hz tone throughout. The right is silent, then 880 Hz from here on. */
export const BEEP_AT = 2
export const TONE = { left: 440, right: 880, level: 0.5 }

/** Writes an H.264 and AAC recording. `timescale` is for .mp4 only. */
export function makeRecording(path: string, seconds: number, rate = '60', size = '1920:1080',
  timescale?: number) {
  const squares =
    `if(between(X,2,${DIGITS + 1})*(between(Y,1,3)+between(Y,5,7)),` +
    `255*mod(floor(N/pow(2,X-2))+gte(Y,5),2),0)`
  const sound =
    `${TONE.level}*sin(2*PI*${TONE.left}*t)|` +
    `if(gte(t,${BEEP_AT}),${TONE.level}*sin(2*PI*${TONE.right}*t),0)`
  run('ffmpeg', [
    ...['-v', 'error', '-y'],
    ...['-f', 'lavfi', '-i', `color=black:s=16x9:r=${rate}:d=${seconds},format=gray,geq=lum='${squares}'`],
    ...['-f', 'lavfi', '-i', `aevalsrc='${sound}':s=48000:c=stereo:d=${seconds}`],
    ...['-vf', `scale=${size}:flags=neighbor,format=yuv420p`],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-c:a', 'aac', '-b:a', '192k'],
    ...(timescale ? ['-video_track_timescale', String(timescale)] : []),
    path,
  ])
}

/** Runs a program and returns what it wrote. */
export function run(program: string, args: string[]): Buffer {
  return execFileSync(program, args, { maxBuffer: 2 ** 30 })
}

/** The number shown by each frame of a file, as ffmpeg decodes it. `crop` is where the grid is. */
export function numbersIn(path: string, crop: string): number[] {
  const { width, height } = GRID
  const raw = run('ffmpeg', [
    ...['-v', 'error', '-i', path, '-an', '-fps_mode', 'passthrough'],
    ...['-vf', `crop=${crop},scale=${width}:${height}:flags=area`],
    ...['-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
  ])
  const size = width * height
  return Array.from({ length: raw.length / size }, (_, n) =>
    readNumber(raw.subarray(n * size, (n + 1) * size)),
  )
}

/** Both channels of a file's sound at 48 kHz, from the moment the file starts. */
export function soundIn(path: string): { left: Float32Array; right: Float32Array } {
  const raw = run('ffmpeg', [
    ...['-v', 'error', '-i', path, '-vn', '-af', 'aresample=async=1:first_pts=0'],
    ...['-ac', '2', '-ar', '48000', '-f', 'f32le', '-'],
  ])
  const both = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
  return {
    left: both.filter((_, i) => i % 2 === 0),
    right: both.filter((_, i) => i % 2 === 1),
  }
}

/** The level of one pitch in a sound, and the level of everything else in it. */
export function measureTone(sound: Float32Array, pitch: number): { level: number; rest: number } {
  const step = (2 * Math.PI * pitch) / 48000
  let sine = 0
  let cosine = 0
  let power = 0
  for (const [i, value] of sound.entries()) {
    sine += value * Math.sin(step * i)
    cosine += value * Math.cos(step * i)
    power += value * value
  }
  const level = (2 * Math.hypot(sine, cosine)) / sound.length
  return { level, rest: Math.sqrt(Math.max(0, power / sound.length - level ** 2 / 2)) }
}
