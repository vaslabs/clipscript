/**
 * What the effects look like: captions, logos, the blurred background and old video tape. The
 * numbers are those of advanced/graph.py, pipeline/caption.py and extensions/.
 *
 * This is the only place that draws captions.
 */
import { CantUse } from '../media/source.ts'
import { type Font, FONT_NAMES, isBuiltIn } from '../model/fonts.ts'
import type { Position } from '../model/project.ts'
import { roundEven } from '../model/time.ts'
import { type AnimationState, animationState } from './animate.ts'
import {
  canvasMeasure, captionFits, type CaptionLayout, CaptionProblem, characterCount, coveredMargins,
  layoutCaption, revealed, setCaptionFont,
} from './caption.ts'
import { readCharacters } from './characterTable.ts'
import { type Box, shares, type Step } from './plan.ts'
import { makeRuler, setRuler } from './rulers.ts'

export type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type StepOf<T extends Step['type']> = Extract<Step, { type: T }>

/** Where a picture is on the canvas: its pixel (x, y) is at (left + x * across, top + y * down). */
export type Place = { left: number; top: number; across: number; down: number }

export function on(place: Place, { x, y, width, height }: Box): Box {
  return {
    x: place.left + x * place.across, y: place.top + y * place.down,
    width: width * place.across, height: height * place.down,
  }
}

export function newCanvas(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const context = new OffscreenCanvas(width, height).getContext('2d')
  if (!context) throw new Error("this browser can't draw the video")
  context.imageSmoothingQuality = 'high'
  return context
}

/** Frees the memory of a canvas at once, instead of when the browser gets to it. */
export function free({ canvas }: Context): void {
  canvas.width = canvas.height = 0
}

/** Draws only inside a box, unless that is the whole canvas. */
function inside(context: Context, box: Box, draw: () => void): void {
  const { width, height } = context.canvas
  if (box.x <= 0 && box.y <= 0 && box.x + box.width >= width && box.y + box.height >= height) {
    draw()
    return
  }
  context.save()
  context.beginPath()
  context.rect(box.x, box.y, box.width, box.height)
  context.clip()
  draw()
  context.restore()
}

// Captions

const FAMILY = 'Studio Caption'

function fontSet(): FontFaceSet {
  return (globalThis as unknown as { fonts?: FontFaceSet }).fonts ?? document.fonts
}

/** The browser's name for the font of a text. `usual` is what `loadCaptionFont` gave for Montserrat. */
export const familyOf = (font: Font | undefined, usual = FAMILY): string => font ? `${FAMILY} ${font}` : usual

/**
 * Makes a font ready, Montserrat Bold if none is named, and returns the browser's name for it. A
 * page and a worker each need it once. `name` is for someone's own file. Throws CantUse if these bytes aren't a font.
 */
export async function loadCaptionFont(bytes: ArrayBuffer, font?: Font, name = ''): Promise<string> {
  const family = familyOf(font)
  try {
    fontSet().add(await new FontFace(family, bytes).load())
    if (font) setRuler(font, makeRuler(isBuiltIn(font) ? FONT_NAMES[font] : name, readCharacters(bytes), measureWith(family)))
  } catch (cause) {
    throw new CantUse('the caption font', 'damaged', { cause })
  }
  return family
}

function measureWith(family: string) {
  const context = newCanvas(1, 1)
  // Large, as a canvas may round what it says about heights.
  const SIZE = 1000
  return (word: string) => {
    setCaptionFont(context, SIZE, family)
    const box = context.measureText(word)
    return { width: box.width / SIZE, up: box.actualBoundingBoxAscent / SIZE, down: box.actualBoundingBoxDescent / SIZE }
  }
}

/** Without this check, a canvas would quietly use another font. */
export function fontIsReady(family: string): boolean {
  for (const face of fontSet())
    if (face.family.replaceAll(/["']/g, '') === family && face.status === 'loaded') return true
  return false
}

type Sprite = { drawing: OffscreenCanvasRenderingContext2D; layout: CaptionLayout; shown: string }
/** More than are ever on screen at once, in any sensible clip. */
const KEPT_SPRITES = 12

function keyOf({ id, width, height, words, position, size, color, font }: StepOf<'text'>): string {
  return JSON.stringify([id, width, height, words, position, size, color, font])
}

/** Lays out each caption once and keeps its drawing while it is on screen. */
export class Captions {
  readonly #family: string
  readonly #layouts = new Map<string, CaptionLayout | CaptionProblem>()
  readonly #sprites = new Map<string, Sprite>()

  constructor(family: string) {
    this.#family = family
  }

  /** Why the command line would refuse this caption, or null. Lays it out, but only once. */
  problem(step: StepOf<'text'>): CaptionProblem | null {
    const layout = this.#layout(step)
    return layout instanceof CaptionProblem ? layout : null
  }

  /**
   * `scale` is the size of the finished picture compared with the real one. Throws the
   * caption's problem, so ask for that before drawing anything.
   */
  draw(context: Context, step: StepOf<'text'>, place: Place, visible: Box, scale: number): void {
    const how = animationState(step.animation, step.elapsed, step.duration, characterCount(step.words))
    if (!how.alpha) return
    const { drawing, layout } = this.#sprite(step, how.reveal, Math.min(1, scale))
    const box = placeCaption(layout, how, step)
    if (!box) return
    const { x, y, width, height } = on(place, box)
    inside(context, visible, () => {
      context.globalAlpha = how.alpha
      context.drawImage(drawing.canvas, x, y, width, height)
      context.globalAlpha = 1
    })
  }

  close(): void {
    for (const { drawing } of this.#sprites.values()) free(drawing)
    this.#sprites.clear()
  }

  #layout(step: StepOf<'text'>): CaptionLayout | CaptionProblem {
    const key = keyOf(step)
    let layout = this.#layouts.get(key)
    if (!layout) {
      layout = this.#layOut(step)
      this.#layouts.set(key, layout)
    }
    return layout
  }

  #layOut(step: StepOf<'text'>): CaptionLayout | CaptionProblem {
    const { width, height } = step
    try {
      // Much quicker than finding out by laying it out.
      if (!captionFits(step, width, height))
        return new CaptionProblem('the caption is too long to fit in the frame')
      return layoutCaption(step, width, height, canvasMeasure(newCanvas(1, 1), familyOf(step.font, this.#family)))
    } catch (error) {
      if (error instanceof CaptionProblem) return error
      throw error
    }
  }

  #sprite(step: StepOf<'text'>, reveal: number, scale: number): Sprite {
    const key = keyOf(step)
    const layout = this.#layout(step)
    if (layout instanceof CaptionProblem) throw layout
    const lines = reveal === 1 ? layout.lines : revealed(layout.lines, reveal)
    const shown = JSON.stringify([scale, lines.map((line) => line.text.length)])
    let sprite = this.#sprites.get(key)
    if (sprite?.shown === shown) return sprite
    const [width, height] = [Math.ceil(layout.width * scale), Math.ceil(layout.height * scale)]
    if (!sprite) {
      sprite = { drawing: newCanvas(width, height), layout, shown }
      this.#sprites.set(key, sprite)
      if (this.#sprites.size > KEPT_SPRITES) {
        const [oldest, { drawing }] = this.#sprites.entries().next().value!
        free(drawing)
        this.#sprites.delete(oldest)
      }
    }
    sprite.shown = shown
    const { drawing } = sprite
    // This also clears it.
    drawing.canvas.width = width
    drawing.canvas.height = height
    drawing.scale(width / layout.width, height / layout.height)
    setCaptionFont(drawing, layout.size, familyOf(step.font, this.#family))
    drawing.lineJoin = 'round'
    drawing.lineWidth = 2 * layout.stroke
    drawing.strokeStyle = layout.outline
    drawing.fillStyle = layout.color
    // Line by line, so an outline may cover part of the line above it, as in Python.
    for (const { text, x, baseline } of lines) {
      if (!text) continue
      drawing.strokeText(text, x, baseline)
      drawing.fillText(text, x, baseline)
    }
    return sprite
  }
}

/** Where a caption is in its picture at one moment, as `compose` in pipeline/caption.py. */
export function placeCaption(layout: Box, how: AnimationState,
  picture: { width: number; height: number }): Box | null {
  const [width, height] = how.scale === 1 ? [layout.width, layout.height]
    : [roundEven(layout.width * how.scale), roundEven(layout.height * how.scale)]
  if (Math.min(width, height) < 1) return null
  return {
    x: roundEven(layout.x + how.dx * picture.width + (layout.width - width) / 2),
    y: roundEven(layout.y + how.dy * picture.height + (layout.height - height) / 2),
    width, height,
  }
}

// Logos

/** Where a logo goes, as extensions/logo.py. */
export function placeLogo(image: { width: number; height: number }, picture: { width: number; height: number },
  size: number, position: Position): Box {
  const side = roundEven(picture.width * 0.04)
  const [top, bottom] = coveredMargins(picture.width, picture.height) ?? [side, side]
  const { across, down } = shares(position)
  const width = Math.max(2, roundEven(picture.width * size))
  const height = Math.max(1, Math.round(width * image.height / image.width))
  const x = side + (picture.width - width - 2 * side) * across
  const y = down === 0.5 ? (picture.height - height) / 2
    : top + (picture.height - height - top - bottom) * down
  // ffmpeg stores colors for pairs of pixels, so it moves things to even places.
  return { x: 2 * Math.floor(Math.trunc(x) / 2), y: 2 * Math.floor(Math.trunc(y) / 2), width, height }
}

export function drawLogo(context: Context, image: ImageBitmap, step: StepOf<'logo'>, place: Place,
  visible: Box): void {
  const { x, y, width, height } = on(place, placeLogo(image, step, step.size, step.position))
  inside(context, visible, () => context.drawImage(image, x, y, width, height))
}

// The blurred background

/** It is blurred while small, which looks the same and is much quicker. */
const SMALLER = 8
const BLUR = 5
/** Room around it for the blur to look at. */
const EDGE = 16

export class Backdrop {
  #sharp: OffscreenCanvasRenderingContext2D | null = null
  #blurred: OffscreenCanvasRenderingContext2D | null = null

  /** `paint` draws the picture before this step, at a place, inside a box. */
  draw(context: Context, step: StepOf<'blur'>, box: Box, visible: Box,
    paint: (context: Context, place: Place, visible: Box) => void): void {
    const [width, height] = [Math.floor(step.width / SMALLER), Math.floor(step.height / SMALLER)]
    const sharp = this.#sharp ??= newCanvas(width + 2 * EDGE, height + 2 * EDGE)
    const blurred = this.#blurred ??= newCanvas(width + 2 * EDGE, height + 2 * EDGE)
    const { canvas } = sharp
    const [across, down] = [width / step.back.width, height / step.back.height]
    const picture = { x: EDGE, y: EDGE, width, height }
    paint(sharp, {
      left: EDGE - step.back.x * across, top: EDGE - step.back.y * down, across, down,
    }, picture)
    dim(sharp, 0.6, picture)
    // Beyond the edges, ffmpeg goes on with the last pixels.
    const [right, bottom] = [EDGE + width, EDGE + height]
    sharp.drawImage(canvas, EDGE, EDGE, 1, height, 0, EDGE, EDGE, height)
    sharp.drawImage(canvas, right - 1, EDGE, 1, height, right, EDGE, EDGE, height)
    sharp.drawImage(canvas, 0, EDGE, canvas.width, 1, 0, 0, canvas.width, EDGE)
    sharp.drawImage(canvas, 0, bottom - 1, canvas.width, 1, 0, bottom, canvas.width, EDGE)
    blurred.filter = `blur(${BLUR}px)`
    blurred.drawImage(canvas, 0, 0)
    // Nothing in it is sharp, so the quick way to enlarge it is good enough.
    context.imageSmoothingQuality = 'low'
    inside(context, visible, () => context.drawImage(
      blurred.canvas, EDGE, EDGE, width, height, box.x, box.y, box.width, box.height))
    context.imageSmoothingQuality = 'high'
  }

  close(): void {
    for (const context of [this.#sharp, this.#blurred]) if (context) free(context)
    this.#sharp = this.#blurred = null
  }
}

/** 1 leaves a box as it is, and 0 makes it black. */
export function dim(context: Context, brightness: number, { x, y, width, height }: Box): void {
  context.fillStyle = `rgb(0 0 0 / ${1 - brightness})`
  context.fillRect(x, y, width, height)
}

/** The weights are those of the brightness in HD video, as in ffmpeg's `hue=s=0`. */
export const GRAY = 'grayscale(1)'

export function takeColorOut(context: Context, { x, y, width, height }: Box): void {
  context.filter = GRAY
  context.drawImage(context.canvas, x, y, width, height, x, y, width, height)
  context.filter = 'none'
}

// Old video tape

const GRAIN = 256
/** Transparent black and white dots. */
let grain: OffscreenCanvasRenderingContext2D | null = null

function grainTile(): OffscreenCanvas {
  if (!grain) {
    grain = newCanvas(GRAIN, GRAIN)
    const dots = grain.createImageData(GRAIN, GRAIN)
    let state = 1
    for (let i = 0; i < dots.data.length; i += 4) {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
      dots.data.fill(state & 0x10000 ? 255 : 0, i, i + 3)
      dots.data[i + 3] = state >>> 23
    }
    grain.putImageData(dots, 0, 0)
  }
  return grain.canvas
}

/** Looks random, but is the same each time a frame is drawn. */
function chance(frame: number, which: number): number {
  const mixed = Math.sin(frame * 12.9898 + which * 78.233) * 43758.5453
  return mixed - Math.floor(mixed)
}

function sprinkle(context: Context, box: Box, strength: number, frame: number): void {
  const tile = grainTile()
  context.globalAlpha = strength
  const startX = Math.floor(chance(frame, 1) * GRAIN)
  const startY = Math.floor(chance(frame, 2) * GRAIN)
  for (let y = box.y - startY; y < box.y + box.height; y += GRAIN)
    for (let x = box.x - startX; x < box.x + box.width; x += GRAIN) context.drawImage(tile, x, y)
  context.globalAlpha = 1
}

/**
 * Like extensions/vhs.py, but not the same: soft lines, late and smeared color, less contrast,
 * grain, dark lines, and a torn bottom edge.
 */
export class Tape {
  #color: OffscreenCanvasRenderingContext2D | null = null

  /** `box` is where the whole picture is, and `visible` the part of it that shows. */
  draw(context: Context, strength: number, place: Place, box: Box, visible: Box, frame: number): void {
    const { x, y, width, height } = visible
    const unit = Math.min(box.width, box.height) / 360
    const { canvas } = context
    inside(context, visible, () => {
      // Color has far less detail than brightness, and comes late.
      const less = Math.max(1, (1.5 + 4 * strength) * unit)
      const [w, h] = [Math.max(1, Math.round(width / less)), Math.max(1, Math.round(height / less))]
      const color = this.#color ??= newCanvas(w, h)
      if (color.canvas.width !== w || color.canvas.height !== h) {
        color.canvas.width = w
        color.canvas.height = h
        color.imageSmoothingQuality = 'high'
      }
      color.drawImage(canvas, x, y, width, height, 0, 0, w, h)
      const soft = (0.3 + 0.9 * strength) * unit
      context.globalAlpha = 0.5
      context.drawImage(canvas, x, y, width, height, x + soft, y, width, height)
      context.globalAlpha = 1
      context.globalCompositeOperation = 'color'
      context.drawImage(color.canvas, x + (1 + 5 * strength) * unit, y, width, height)
      context.globalCompositeOperation = 'source-over'

      // From 0..1 to 0.1 * strength..1 - 0.08 * strength.
      context.fillStyle = `rgb(142 142 142 / ${0.18 * strength})`
      context.fillRect(x, y, width, height)
      sprinkle(context, visible, (4 + 22 * strength) / 128, frame)

      const line = Math.max(3 * place.down, 3 * unit)
      context.fillStyle = `rgb(0 0 0 / ${0.06 + 0.2 * strength})`
      context.beginPath()
      for (let at = box.y; at < y + height; at += line) context.rect(x, at, width, line / 3)
      context.fill()

      const tall = Math.max(4 * place.down, (4 + 8 * strength) * unit)
      const top = Math.max(y, box.y + box.height - tall)
      const shown = y + height - top
      if (shown > 0) {
        const torn = (6 + 24 * strength) * unit * (0.5 + 0.5 * chance(frame, 3))
        context.drawImage(canvas, x, top, width, shown, x + torn, top, width, shown)
        const strip = { x, y: top, width, height: shown }
        inside(context, strip, () => sprinkle(context, strip, 0.3, frame + 0.5))
      }
    })
  }

  close(): void {
    if (this.#color) free(this.#color)
    this.#color = null
  }
}
