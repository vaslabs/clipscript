/**
 * Turns a drawn frame into the colors that ordinary videos are stored in: BT.709, limited range,
 * with one color for every four pixels. Left to itself, Chrome stores canvases in full range,
 * which some players and apps show too dark or too pale.
 */

/** What the numbers mean, for the encoder to write into the file. */
export const VIDEO_COLORS = {
  primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false,
} as const satisfies VideoColorSpaceInit

/** Shares of red, green and blue, in 65536ths. */
const ONE = 65536
const share = (part: number, range: number) => Math.round(part * range / 255 * ONE)
const [RED, GREEN, BLUE] = [0.2126, 0.7152, 0.0722]
const LIGHT = { r: share(RED, 219), g: share(GREEN, 219), b: share(BLUE, 219) }
const [TO_BLUE, TO_RED] = [2 * (1 - BLUE), 2 * (1 - RED)]
const CB = { r: share(-RED / TO_BLUE, 224), g: share(-GREEN / TO_BLUE, 224), b: share(0.5, 224) }
const CR = { r: share(0.5, 224), g: share(-GREEN / TO_RED, 224), b: share(-BLUE / TO_RED, 224) }
/** What is added so that shifting rounds to the nearest. */
const LIGHT_ZERO = 16 * ONE + ONE / 2
/** Colors are worked out from the sum of four pixels. */
const COLOR_ZERO = (128 * ONE + ONE / 2) * 4

export const sizeOfI420 = (width: number, height: number) => width * height * 3 / 2

/** `rgba` holds the rows of a picture without see-through parts. Its sides have to be even. */
export function toI420(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, to: Uint8Array): void {
  // A pixel at a time is much quicker to read than each of its bytes. The lowest byte is red on
  // every computer that runs these browsers.
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height)
  const { r: lr, g: lg, b: lb } = LIGHT
  let blue = width * height
  let red = blue + blue / 4
  for (let y = 0; y < height; y += 2) {
    let above = y * width
    let below = above + width
    for (const end = below; above < end; above += 2, below += 2) {
      const a = pixels[above]!, b = pixels[above + 1]!, c = pixels[below]!, d = pixels[below + 1]!
      const ar = a & 255, ag = a >> 8 & 255, ab = a >> 16 & 255
      const br = b & 255, bg = b >> 8 & 255, bb = b >> 16 & 255
      const cr = c & 255, cg = c >> 8 & 255, cb = c >> 16 & 255
      const dr = d & 255, dg = d >> 8 & 255, db = d >> 16 & 255
      to[above] = lr * ar + lg * ag + lb * ab + LIGHT_ZERO >> 16
      to[above + 1] = lr * br + lg * bg + lb * bb + LIGHT_ZERO >> 16
      to[below] = lr * cr + lg * cg + lb * cb + LIGHT_ZERO >> 16
      to[below + 1] = lr * dr + lg * dg + lb * db + LIGHT_ZERO >> 16
      const r = ar + br + cr + dr, g = ag + bg + cg + dg, blues = ab + bb + cb + db
      to[blue++] = CB.r * r + CB.g * g + CB.b * blues + COLOR_ZERO >> 18
      to[red++] = CR.r * r + CR.g * g + CR.b * blues + COLOR_ZERO >> 18
    }
  }
}
