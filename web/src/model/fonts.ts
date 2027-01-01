/** The fonts for texts, apart from Montserrat, which is used when a text names none. */
export const FONTS = ['narrow', 'comic', 'classic', 'retro'] as const
/** As in a script, and as in FONTS in pipeline/fonts.py. */
export type Font = typeof FONTS[number]

export const DEFAULT_FONT_NAME = 'Montserrat'
export const FONT_NAMES: Record<Font, string> = {
  narrow: 'Narrow', comic: 'Comic', classic: 'Classic', retro: 'Retro',
}
/** The text height as a share of the usual one. */
export const FONT_SCALES: Record<Font, number> = { narrow: 1, comic: 1, classic: 1, retro: 0.7 }
