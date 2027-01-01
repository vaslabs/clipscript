/** Loads the fonts for texts: those that the project uses, and all once someone looks at the list. */
import { effect, signal } from '@preact/signals'
import { type Font, FONTS, isBuiltIn } from '../model/fonts.ts'
import type { Clip } from '../model/project.ts'
import { broken, missing } from './kept.ts'
import { fileFor, project } from './studio.ts'

/** Read by everything that says what is wrong with a text, which isn't known before. */
export const loadedFonts = signal<ReadonlySet<Font>>(new Set())
export const failedFonts = signal<ReadonlySet<Font>>(new Set())
const coming = new Map<Font, Promise<boolean>>()

/** Someone's own font. Without its file, or with a bad one, its texts are marked like a logo. */
async function loadOwn(font: Font): Promise<void> {
  const media = project.peek()?.media.find((one) => one.id === font)
  if (!media || missing.peek().has(font) || broken.peek().has(font)) throw new Error('this font is not here')
  const file = await fileFor(media)
  if (!file) {
    missing.value = new Set([...missing.peek(), font])
    throw new Error(`${media.name} is not here`)
  }
  const engine = await import('./engine.ts')
  try {
    await engine.loadFont(font, new File([file], media.name))
  } catch (error) {
    broken.value = new Set([...broken.peek(), font])
    throw error
  }
}

/** Whether it is there now. One that failed is tried again. */
export function fetchFont(font: Font): Promise<boolean> {
  if (loadedFonts.peek().has(font)) return Promise.resolve(true)
  let wait = coming.get(font)
  if (!wait) {
    wait = (isBuiltIn(font) ? import('./engine.ts').then((engine) => engine.loadFont(font)) : loadOwn(font)).then(() => {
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
  const own = project.peek()?.media.filter((one) => one.kind === 'font').map((one) => one.id) ?? []
  await Promise.all([fetchFonts([...FONTS, ...own]), import('./engine.ts').then((engine) => engine.loadFont()).catch(console.warn)])
}

const gone = (font: Font) => missing.value.has(font) || broken.value.has(font)

// Not again after every edit if it failed. Whoever needs it tries once more. Someone's own font is
// tried again once its file is back.
effect(() => {
  const clips = project.value?.clips
  if (clips) void fetchFonts(fontsIn(clips).filter((one) =>
    !failedFonts.peek().has(one) || !isBuiltIn(one) && !gone(one)))
})
