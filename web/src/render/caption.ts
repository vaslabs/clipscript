/**
 * Where a caption goes and how it wraps: `layout` in pipeline/render.py, line for line. Nothing
 * is drawn here, and text is measured by whoever asks, so it also works without a browser.
 */
import { type Effect, type TextSize, UNWRITABLE } from '../model/project.ts'
import { roundEven } from '../model/time.ts'
import { fontScale } from '../model/fonts.ts'
import { missingText, rulerOf } from './rulers.ts'

/** A text effect, or anything with the same looks. */
export type Caption =
  Pick<Extract<Effect, { type: 'text' }>, 'words' | 'position' | 'size' | 'color' | 'font'>

/** Text height and top and bottom margin, as a share of the frame's shorter side. */
const TEXT_SIZE: Record<TextSize, number> = { small: 0.05, default: 0.075, big: 0.12 }
const MARGIN_Y = 0.07
/** Distance between lines, as a share of the text height. */
const LINE_HEIGHT = 1.2
/** Left and right margin, as a share of the width; text wraps to what is left. */
const MARGIN_X = 0.05
/** Phone apps cover these shares of a vertical video's height: advanced/video.py. */
const COVERED_TOP = 0.14
const COVERED_BOTTOM = 0.2
/** Captions shrink to fit, down to this text height in pixels. */
const SMALLEST = 6

/** Why a caption can't be shown, in the command line's words. */
export class CaptionProblem extends Error {
  override name = 'CaptionProblem'
}

/** One line of text in pixels, from where it starts on its baseline. Up is negative. */
export type Measured = {
  /** How far along the next character would be. */
  width: number
  /** The box around the ink, without an outline. */
  left: number
  top: number
  right: number
  bottom: number
}
export type Measure = (text: string, size: number) => Measured

export type Line = { text: string; x: number; baseline: number }
export type CaptionLayout = {
  /** The caption's box in the frame when at rest. Animations scale around its middle. */
  x: number
  y: number
  width: number
  height: number
  /** Text height in pixels, for the font. */
  size: number
  /** Width of the outline on each side: on a canvas, `lineWidth` is twice this. */
  stroke: number
  color: string
  outline: 'black' | 'white'
  /** Positions inside the box. */
  lines: Line[]
}

/** The words as they are shown: on one line, until they are wrapped. */
export function shownWords(words: string): string {
  return words.replace(new RegExp(UNWRITABLE, 'gu'), ' ').replace(/\s+/g, ' ').trim()
}

/** Python counts characters, not UTF-16 units. */
export function characterCount(words: string): number {
  return Array.from(shownWords(words)).length
}

/** Black, unless the text is so dark that it would blend in. */
function outlineFor(color: string): 'black' | 'white' {
  const digits = color.length === 4 ? color.replace(/[^#]/g, '$&$&') : color
  const [red, green, blue] = [1, 3, 5]
    .map((at) => Number.parseInt(digits.slice(at, at + 2), 16)) as [number, number, number]
  const brightness = (red * 19595 + green * 38470 + blue * 7471 + 0x8000) >> 16
  return brightness < 60 ? 'white' : 'black'
}

function outlineWidth(size: number): number {
  return Math.max(1, roundEven(size * 0.09))
}

function startSize({ size, font }: Pick<Caption, 'size' | 'font'>, width: number, height: number): number {
  return roundEven(Math.min(width, height) * TEXT_SIZE[size] * fontScale(font))
}

/** The next text height to try when a caption doesn't fit. */
function shrunk(size: number): number {
  return Math.floor(size * 0.92)
}

function wrap(words: readonly string[], fits: (line: string) => boolean): string[] {
  const lines: string[] = []
  for (const word of words) {
    const longer = `${lines.at(-1)} ${word}`
    if (lines.length && fits(longer)) lines[lines.length - 1] = longer
    else lines.push(word)
  }
  return lines
}

/** Wraps to the fewest lines, then evens out their lengths. */
function balancedWrap(words: readonly string[], widthOfLine: (line: string) => number,
  width: number): string[] {
  const lines = wrap(words, (line) => widthOfLine(line) <= width)
  let low = Math.floor(Math.floor(width / lines.length) / 2)
  let high = width
  while (high - low > 4) {
    const middle = Math.floor((low + high) / 2)
    const attempt = wrap(words, (line) => widthOfLine(line) <= middle)
    if (attempt.length <= lines.length) high = middle
    else low = middle
  }
  return wrap(words, (line) => widthOfLine(line) <= high)
}

/** Top and bottom margins that phone apps cover, or null if the picture isn't phone-shaped. */
export function coveredMargins(width: number, height: number): [number, number] | null {
  if (width * 1920 > height * 1080) return null
  return [roundEven(height * COVERED_TOP), roundEven(height * COVERED_BOTTOM)]
}

/** Top and bottom margins. */
function marginsY(width: number, height: number): [number, number] {
  const covered = coveredMargins(width, height)
  if (covered) return covered
  const margin = roundEven(Math.min(width, height) * MARGIN_Y)
  return [margin, margin]
}

/**
 * Wraps a caption and works out where it rests in a frame of this size, which is the video's
 * where the text is added. Throws CaptionProblem for what the command line would refuse.
 */
export function layoutCaption(caption: Caption, width: number, height: number,
  measure: Measure): CaptionLayout {
  const text = shownWords(caption.words)
  if (!text) throw new CaptionProblem('the text is empty')
  const ruler = rulerOf(caption.font)
  const missing = ruler?.missing(text)
  if (ruler && missing) throw new CaptionProblem(missingText(ruler, missing))

  const words = text.split(' ')
  const place = caption.position.split('-')
  const vertical = place.find((one) => one === 'top' || one === 'bottom') ?? 'center'
  const horizontal = place.find((one) => one === 'left' || one === 'right') ?? 'center'
  const align = { left: 0, center: 0.5, right: 1 }[horizontal]
  const marginX = roundEven(width * MARGIN_X)
  const [marginTop, marginBottom] = marginsY(width, height)
  const roomX = width - 2 * marginX
  const roomY = height - marginTop - marginBottom

  for (let size = startSize(caption, width, height); ;) {
    const { texts, stroke, boxes, xs, baselines } = setLines(words, size, roomX, align, measure)
    const left = Math.floor(Math.min(...boxes.map((box, i) => xs[i]! + box.left)) - stroke) - 1
    const top = Math.floor(Math.min(...boxes.map((box, i) => baselines[i]! + box.top)) - stroke) - 1
    const right = Math.ceil(Math.max(...boxes.map((box, i) => xs[i]! + box.right)) + stroke) + 1
    const bottom =
      Math.ceil(Math.max(...boxes.map((box, i) => baselines[i]! + box.bottom)) + stroke) + 1
    const [w, h] = [right - left, bottom - top]
    if (w <= roomX && h <= roomY) {
      return {
        x: {
          left: marginX, center: Math.floor((width - w) / 2), right: width - marginX - w,
        }[horizontal],
        y: {
          top: marginTop, center: Math.floor((height - h) / 2), bottom: height - marginBottom - h,
        }[vertical],
        width: w, height: h, size, stroke, color: caption.color, outline: outlineFor(caption.color),
        lines: texts.map((line, i) =>
          ({ text: line, x: xs[i]! - left, baseline: baselines[i]! - top })),
      }
    }
    size = shrunk(size)
    if (size < SMALLEST) throw new CaptionProblem('the caption is too long to fit in the frame')
  }
}

/** The lines at one text height, whether they fit or not. */
function setLines(words: readonly string[], size: number, roomX: number, align: number,
  measure: Measure) {
  const stroke = outlineWidth(size)
  const texts = balancedWrap(words, (line) => measure(line, size).width, roomX - 2 * stroke)
  const boxes = texts.map((line) => measure(line, size))
  const widest = Math.max(...boxes.map((box) => box.width))
  return {
    texts, stroke, boxes, xs: boxes.map((box) => (widest - box.width) * align),
    baselines: texts.map((_, i) => i * size * LINE_HEIGHT),
  }
}

/** The lines with only the first `share` of their characters, for the typewriter. */
export function revealed(lines: readonly Line[], share: number): Line[] {
  const characters = lines.map((line) => Array.from(line.text))
  let count = roundEven(share * characters.reduce((sum, line) => sum + line.length, 0))
  return lines.map((line, i) => {
    const text = characters[i]!.slice(0, count).join('')
    count = Math.max(0, count - characters[i]!.length)
    return { ...line, text }
  })
}

// Measuring

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Prepares a canvas for measuring or drawing captions of this text height. */
export function setCaptionFont(context: Context, size: number, family: string): void {
  context.font = `${size}px "${family}"`
  context.fontKerning = 'normal'
  // Without it, widths may be rounded, and lines could break elsewhere.
  context.textRendering = 'geometricPrecision'
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
}

/**
 * Measures with a canvas. `family` must come from `loadCaptionFont`. Don't check for the font
 * with document.fonts.check(): it returns true even without it, and widths would be wrong.
 */
export function canvasMeasure(context: Context, family: string): Measure {
  return (text, size) => {
    setCaptionFont(context, size, family)
    const box = context.measureText(text)
    // In whole pixels, and at least as wide as the text itself, like Pillow's.
    return {
      width: box.width,
      left: Math.min(0, Math.floor(-box.actualBoundingBoxLeft)),
      top: Math.floor(-box.actualBoundingBoxAscent),
      right: Math.ceil(Math.max(box.width, box.actualBoundingBoxRight)),
      bottom: Math.ceil(box.actualBoundingBoxDescent),
    }
  }
}

/**
 * Without kerning, a text's width is this uncertain: a digit after a quote moves a little away,
 * and capitals like AVA move together. Lines may break differently at each of these.
 */
const KERNING = [0.96, 0.97, 0.98, 0.99, 1, 1.01, 1.02]

/**
 * Whether a caption fits in a frame, judged without drawing, so that it can run while someone
 * types. The ruler of its font has to be there. It follows layoutCaption, but adds up the widths of words instead of measuring lines.
 * It is careful: very long captions, in the smallest letters, may be refused although they fit.
 * It is not a guarantee: a few repeated pairs, such as ľ and ', are wider than KERNING allows.
 */
export function captionFits(caption: Pick<Caption, 'words' | 'size' | 'font'>, width: number,
  height: number): boolean {
  const ruler = rulerOf(caption.font)
  if (!ruler) throw new Error('this font is not loaded')
  const shown = shownWords(caption.words).split(' ')
  const words = shown.map(ruler.width)
  const space = ruler.width(' ')
  const tall = ruler.height(shown)
  const [marginTop, marginBottom] = marginsY(width, height)
  const roomX = width - 2 * roundEven(width * MARGIN_X)
  const roomY = height - marginTop - marginBottom

  const fitsAt = (size: number, scale: number): boolean => {
    const outline = 2 * outlineWidth(size)
    const most = Math.floor(((roomY - outline - 4) / size - tall) / LINE_HEIGHT) + 1
    /** Wraps to this width, in pixels. Stops when there are too many lines. */
    const wrapTo = (room: number) => {
      let [lines, widest, used] = [1, 0, -space]
      for (const word of words) {
        if ((used + space + word) * size * scale <= room) used += space + word
        else {
          // The very first word stays on the first line.
          if (used >= 0) lines++
          used = word
          if (lines > most) break
        }
        widest = Math.max(widest, used)
      }
      return { lines, widest: widest * size * scale }
    }
    const { lines } = wrapTo(roomX - outline)
    if (lines > most) return false
    let low = Math.floor(Math.floor((roomX - outline) / lines) / 2)
    let high = roomX - outline
    while (high - low > 4) {
      const middle = Math.floor((low + high) / 2)
      if (wrapTo(middle).lines <= lines) high = middle
      else low = middle
    }
    // The box has a pixel to spare on each side, and one for letters that stick out.
    return Math.ceil(wrapTo(high).widest) + outline + 3 <= roomX
  }
  // The first height is tried even if it is below the smallest, in a tiny frame.
  let size = startSize(caption, width, height)
  do {
    const tried = size
    if (KERNING.every((scale) => fitsAt(tried, scale))) return true
    size = shrunk(size)
  } while (size >= SMALLEST)
  return false
}
