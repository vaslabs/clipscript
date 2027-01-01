/** The fonts for texts, apart from Montserrat, which is used when a text names none. */
export const FONTS = ['narrow', 'comic', 'classic', 'retro'] as const
/** As in a script, and as in FONTS in pipeline/fonts.py. */
export type BuiltIn = typeof FONTS[number]
/** One of those, or the id of a font file in the project. */
export type Font = BuiltIn | (string & {})

export const isBuiltIn = (font: Font): font is BuiltIn => (FONTS as readonly string[]).includes(font)

export const DEFAULT_FONT_NAME = 'Montserrat'
export const FONT_NAMES: Record<BuiltIn, string> = {
  narrow: 'Narrow', comic: 'Comic', classic: 'Classic', retro: 'Retro',
}
/** What people call it: for a file, its name. */
export const fontName = (font: Font | undefined, files: readonly { id: string; name: string }[]): string =>
  !font ? DEFAULT_FONT_NAME : isBuiltIn(font) ? FONT_NAMES[font]
    : files.find((one) => one.id === font)?.name ?? 'A font'

/** The text height as a share of the usual one. */
export const fontScale = (font: Font | undefined): number => font === 'retro' ? 0.7 : 1
