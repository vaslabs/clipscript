/** Numbers as people read and type them. */
import { formatTime, parseTime } from '../model/time.ts'

/** How long something is: 6.5 s, or 7 min 55 s. */
export function seconds(length: number): string {
  const tenths = Math.round(length * 10) / 10
  if (tenths < 60) return `${tenths} s`
  const whole = Math.round(length)
  return `${Math.floor(whole / 60)} min${whole % 60 ? ` ${whole % 60} s` : ''}`
}

/**
 * A length or a moment that was added up, to the nearest millisecond. Times that choose a frame
 * are rounded down instead, by formatTime.
 */
export const lengthText = (length: number) => formatTime(Math.round(length * 1000) / 1000)

/** To a tenth of a second, for lists. The exact time is shown where it can be changed. */
export const shortTime = (at: number) => formatTime(Math.round(at * 10) / 10)

/** Always with milliseconds, so that a running clock doesn't change width. */
export function fullTime(at: number): string {
  const [whole, rest = ''] = formatTime(at).split('.')
  return `${whole}.${rest.padEnd(3, '0')}`
}

/** A typed time in seconds, or null. 3109 means 31:09, because colons are slow to type. */
export function typedTime(typed: string): number | null {
  const digits = /^(\d{1,4})(\d\d)([.,]\d*)?$/.exec(typed.trim())
  if (!digits) return parseTime(typed)
  const [, front, last, rest = ''] = digits
  return parseTime(front!.length > 2 ? `${front!.slice(0, -2)}:${front!.slice(-2)}:${last}${rest}`
    : `${front}:${last}${rest}`)
}

export function sizeText(bytes: number): string {
  if (bytes >= 999.5e6) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1000))} kB`
}

export const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
