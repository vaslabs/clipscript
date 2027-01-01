/** Loads the fonts for texts: those that the project uses, and all once someone looks at the list. */
import { effect, signal } from '@preact/signals'
import { type Font, FONTS } from '../model/fonts.ts'
import type { Clip } from '../model/project.ts'
import { project } from './studio.ts'

/** Read by everything that says what is wrong with a text, which isn't known before. */
export const loadedFonts = signal<ReadonlySet<Font>>(new Set())
export const failedFonts = signal<ReadonlySet<Font>>(new Set())
const coming = new Map<Font, Promise<boolean>>()

/** Whether it is there now. One that failed is tried again. */
export function fetchFont(font: Font): Promise<boolean> {
  if (loadedFonts.peek().has(font)) return Promise.resolve(true)
  let wait = coming.get(font)
  if (!wait) {
    wait = import('./engine.ts').then((engine) => engine.loadFont(font)).then(() => {
      failedFonts.value = new Set([...failedFonts.peek()].filter((one) => one !== font))
      loadedFonts.value = new Set([...loadedFonts.peek(), font])
      return true
    }, (error: unknown) => {
      console.warn(error)
      failedFonts.value = new Set([...failedFonts.peek(), font])
      return false
    }).finally(() => coming.delete(font))
    coming.set(font, wait)
  }
  return wait
}

export const fontsIn = (clips: readonly Clip[]): Font[] => [...new Set(
  clips.flatMap(({ finish, parts }) => [finish, ...parts.map((one) => one.effects)]).flat()
    .flatMap((one) => one.type === 'text' && one.font ? [one.font] : []))]

/** Gives the ones that can't be loaded. */
export async function fetchFonts(fonts: readonly Font[]): Promise<Font[]> {
  const there = await Promise.all(fonts.map(fetchFont))
  return fonts.filter((_, i) => !there[i])
}

/** For the list, where Montserrat is shown in its own look too. */
export async function fetchAllFonts(): Promise<void> {
  await Promise.all([fetchFonts(FONTS), import('./engine.ts').then((engine) => engine.loadFont()).catch(console.warn)])
}

// Not again after every edit if it failed. Whoever needs it tries once more.
effect(() => {
  const clips = project.value?.clips
  if (clips) void fetchFonts(fontsIn(clips).filter((one) => !failedFonts.peek().has(one)))
})
