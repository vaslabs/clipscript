/** How each animation moves a caption over time: pipeline/animate.py, line for line. */
import type { Animation } from '../model/project.ts'

type Entrance = Exclude<Animation, 'none'>

/** Seconds each entrance takes. Typewriter depends on the length of the text. */
const ENTRANCE: Record<Exclude<Entrance, 'typewriter'>, number> = {
  'fade-in': 0.5, 'slide-up': 0.5, 'slide-down': 0.5, 'slide-left': 0.5, 'slide-right': 0.5,
  pop: 0.4, bounce: 0.9,
}
const CHARACTERS_PER_SECOND = 20
const EXIT = 0.25
/** Short captions squeeze both, so the text always rests in between. */
const MAX_ENTRANCE_SHARE = 0.6
const MAX_EXIT_SHARE = 0.2

const SLIDE_DISTANCE = 0.3
const BOUNCE_HEIGHT = 0.4

/** How a caption differs from resting. */
export type AnimationState = {
  alpha: number
  /** Share of the frame's width, and of its height. */
  dx: number
  dy: number
  /** Around the middle of the caption. */
  scale: number
  /** Share of the characters shown; see `revealed`. */
  reveal: number
}
const AT_REST: AnimationState = { alpha: 1, dx: 0, dy: 0, scale: 1, reveal: 1 }

function easeOut(t: number): number {
  return 1 - (1 - t) ** 3
}

function overshoot(t: number): number {
  return 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2
}

/** Falls from 0 to 1, rebounding three times. */
function fall(t: number): number {
  for (const [start, offset, floor] of [[1, 0, 0], [2, 1.5, 0.75], [2.5, 2.25, 0.9375]] as const)
    if (t < start / 2.75) return 7.5625 * (t - offset / 2.75) ** 2 + floor
  return 7.5625 * (t - 2.625 / 2.75) ** 2 + 0.984375
}

function enter(name: Entrance, t: number): AnimationState {
  const alpha = Math.min(1, t * 2)
  const left = SLIDE_DISTANCE * (1 - easeOut(t))
  switch (name) {
    case 'slide-up': return { ...AT_REST, alpha, dy: left }
    case 'slide-down': return { ...AT_REST, alpha, dy: -left }
    case 'slide-left': return { ...AT_REST, alpha, dx: left }
    case 'slide-right': return { ...AT_REST, alpha, dx: -left }
    case 'pop': return { ...AT_REST, alpha, scale: Math.max(0, overshoot(t)) }
    case 'bounce':
      return { ...AT_REST, alpha: Math.min(1, t * 5), dy: -BOUNCE_HEIGHT * (1 - fall(t)) }
    case 'typewriter': return { ...AT_REST, reveal: t }
    case 'fade-in': return { ...AT_REST, alpha: t }
  }
}

/**
 * `elapsed` and `duration` are seconds as watched, and `characters` is the length of the words
 * as shown, from `characterCount`.
 */
export function animationState(name: Animation, elapsed: number, duration: number,
  characters: number): AnimationState {
  if (name === 'none') return AT_REST
  const wanted = name === 'typewriter' ? characters / CHARACTERS_PER_SECOND : ENTRANCE[name]
  const entrance = Math.min(wanted, duration * MAX_ENTRANCE_SHARE)
  const leaving = Math.min(EXIT, duration * MAX_EXIT_SHARE)
  if (elapsed < entrance) return enter(name, elapsed / entrance)
  if (elapsed > duration - leaving)
    return { ...AT_REST, alpha: Math.max(0, (duration - elapsed) / leaving) }
  return AT_REST
}
