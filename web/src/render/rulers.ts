/**
 * What has to be known about a font to say whether a text can be shown in it. Montserrat's is
 * always there, so that typing needs no font. The others' come with their files.
 */
import type { Font } from '../model/fonts.ts'
import { missingCharacter } from '../script/characters.ts'
import { widthOf } from './widths.ts'

export type Ruler = {
  /** What the command line calls the font. */
  name: string
  /** The first character that the font doesn't have. */
  missing: (words: string) => string | undefined
  /** The width of a word, as a share of the text height. */
  width: (word: string) => number
  /** From the top of the tallest letter to the bottom of the lowest, as such a share too. */
  height: (words: readonly string[]) => number
}

const MONTSERRAT: Ruler = {
  name: 'the caption font', missing: missingCharacter, width: widthOf, height: () => 1.35,
}
const rulers = new Map<Font, Ruler>()

/** Undefined until the font is loaded. Then nothing is known about its texts yet. */
export const rulerOf = (font: Font | undefined): Ruler | undefined => font ? rulers.get(font) : MONTSERRAT
export function setRuler(font: Font, ruler: Ruler): void { rulers.set(font, ruler) }

/** They only join or break other characters. The same are in pipeline/fonts.py. */
// oxlint-disable-next-line no-misleading-character-class
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060-\u2064\ufe00-\ufe0f\ufeff]/gu

/** `measure` gives the width of a word and how far it goes up and down, at a text height of 1. */
export function makeRuler(label: string, characters: ReadonlySet<number>,
  measure: (word: string) => { width: number; up: number; down: number }): Ruler {
  const known = new Map<string, ReturnType<typeof measure>>()
  const look = (word: string) => {
    let found = known.get(word)
    if (!found) {
      // Every state of a word while it is typed.
      if (known.size > 5000) known.clear()
      known.set(word, found = measure(word))
    }
    return found
  }
  return {
    name: `the font ${label}`,
    missing: (words) => Array.from(words.normalize('NFC').replace(INVISIBLE, ''))
      .find((one) => !/\s/.test(one) && !characters.has(one.codePointAt(0)!)),
    width: (word) => look(word).width,
    height: (words) => Math.max(...words.map((one) => look(one).up)) + Math.max(...words.map((one) => look(one).down)),
  }
}

/** As the command line says it. */
export const missingText = ({ name }: Ruler, character: string): string => `${name} has no character ${character}`
