/**
 * Draws the frames of a finished clip, for the preview and for the saved video alike.
 *
 * Steps are followed backwards, from the finished picture to the recording. Zooms, crops and
 * shakes then only change where the picture before them goes, so the recording is drawn once, at
 * its final size, and nothing is scaled twice. That is also why a small preview is quick.
 */
import type { VideoSample } from 'mediabunny'
import { evenSize } from '../model/picture.ts'
import { isBuiltIn } from '../model/fonts.ts'
import type { Id } from '../model/project.ts'
import {
  Backdrop, Captions, type Context, dim, drawLogo, familyOf, fontIsReady, free, GRAY, newCanvas, on, type Place,
  takeColorOut, Tape,
} from './effects.ts'
import type { Box, RenderPlan, Step } from './plan.ts'

/** A decoded frame of a recording, the right way up. */
export type Picture = ImageBitmap | VideoFrame | HTMLCanvasElement | OffscreenCanvas
type Size = { width: number; height: number }

function sizeOf(picture: Picture): Size {
  return 'displayWidth' in picture
    ? { width: picture.displayWidth, height: picture.displayHeight } : picture
}

/**
 * Turns a decoded frame into a picture to draw, and closes the frame. Close the picture too.
 * Drawing frames directly made Chrome keep hundreds of megabytes; this way they are freed.
 */
export async function pictureOf(sample: VideoSample): Promise<ImageBitmap> {
  using turned = sample
  if (turned.rotation || turned.flip) {
    const canvas = new OffscreenCanvas(turned.displayWidth, turned.displayHeight)
    const context = canvas.getContext('2d')
    if (!context) throw new Error("this browser can't draw the video")
    turned.draw(context, 0, 0)
    return canvas.transferToImageBitmap()
  }
  const frame = turned.toVideoFrame()
  try {
    return await createImageBitmap(frame)
  } finally {
    frame.close()
  }
}

/** The part of a box inside another, in whole pixels. */
function cropped(box: Box, to: Box): Box {
  const x = Math.max(to.x, Math.round(box.x))
  const y = Math.max(to.y, Math.round(box.y))
  return {
    x, y, width: Math.max(0, Math.min(to.x + to.width, Math.round(box.x + box.width)) - x),
    height: Math.max(0, Math.min(to.y + to.height, Math.round(box.y + box.height)) - y),
  }
}

/** Where a picture goes, if this part of it has to fill `to`. */
function filling(from: Box, to: Box): Place {
  const [across, down] = [to.width / from.width, to.height / from.height]
  return { left: to.x - from.x * across, top: to.y - from.y * down, across, down }
}

/** A whole picture as a box. */
const whole = ({ width, height }: Size): Box => ({ x: 0, y: 0, width, height })

const PROBE = 256

const onlyMoves = ({ type }: Step) => type === 'crop' || type === 'shake' || type === 'black-and-white'

/** Something a clip can't be drawn without. */
export type Problem =
  /** This logo is not among the images, or was closed. Or someone's own font was not loaded. */
  | { type: 'logo'; mediaId: Id }
  /** `loadCaptionFont` was not called here, or did not succeed. */
  | { type: 'font' }
  /** The caption with this effect id, and why the command line would refuse it. */
  | { type: 'caption'; id: Id; message: string }

/** Something is missing. Nothing was drawn, so the canvas still shows what it did. */
export class NotReady extends Error {
  override name = 'NotReady'
  readonly problems: readonly Problem[]
  constructor(problems: readonly Problem[]) {
    super(`can't draw this clip yet: ${JSON.stringify(problems)}`)
    this.problems = problems
  }
}

/**
 * The browser's graphics process stopped, and took with it what was kept there: captions, logos,
 * decoded pictures, and any frames drawn just before. It starts again by itself within a second
 * or so. This painter can't be used any more.
 *
 * - Everyone: close this painter, make the logos again from their files and take the pictures
 *   again from the recording, because those are blank now. Then make a new Painter.
 * - A preview: do that and draw the same frame again, as often as this is thrown.
 * - A saved video: start it again from its first frame. Frames already given to the encoder may
 *   be blank, so never keep that file.
 */
export class DrawingLost extends Error {
  override name = 'DrawingLost'
  constructor() {
    super('the browser lost what was drawn; make a new Painter, logos and pictures, and draw again')
  }
}

/**
 * Draws one clip. It keeps captions and small canvases between frames, so close it.
 *
 * Before a preview or a saved video, ask `problems()`. While saving a video, call `check(context)`
 * after each frame, once it has been copied for the encoder, and once more when the encoder is
 * done, before the file is called finished.
 */
export class Painter {
  readonly #plan: RenderPlan
  readonly #font: string
  readonly #ready = new Set<string>()
  readonly #images: ReadonlyMap<Id, ImageBitmap>
  readonly #captions: Captions
  readonly #backdrop = new Backdrop()
  readonly #tape = new Tape()
  /** Lives as long as the painter, to notice when the graphics process stops. */
  readonly #witness = newCanvas(PROBE, PROBE)
  #lost = false
  /** The size of the canvas compared with the video's. */
  #scale = 1

  /**
   * `font` is the name from `loadCaptionFont` for Montserrat. Others have to be loaded too. `images` are the logos, which stay the caller's
   * to close.
   */
  constructor(plan: RenderPlan, { font, images }: { font: string; images: ReadonlyMap<Id, ImageBitmap> }) {
    this.#plan = plan
    this.#images = images
    this.#font = font
    this.#captions = new Captions(font)
    this.#witness.canvas.addEventListener('contextlost', () => { this.#lost = true })
  }

  /** Everything that is missing for this clip, or can't be drawn. Empty if it is ready. */
  problems(): Problem[] {
    const found = new Map<string, Problem>()
    const seen = new Set<Id>()
    for (let n = 0; n < this.#plan.frameCount; n++) {
      const steps = this.#plan.frameAt(n).steps.filter((step) => {
        const id = step.type === 'text' ? `text ${step.id}` : step.type === 'logo' ? `logo ${step.mediaId}` : null
        if (id === null || seen.has(id)) return false
        seen.add(id)
        return true
      })
      for (const problem of this.#problemsIn(steps)) found.set(JSON.stringify(problem), problem)
    }
    return [...found.values()]
  }

  #problemsIn(steps: readonly Step[]): Problem[] {
    return steps.flatMap((step): Problem[] => {
      // A closed one has no size any more.
      if (step.type === 'logo' && !this.#images.get(step.mediaId)?.width)
        return [{ type: 'logo', mediaId: step.mediaId }]
      if (step.type !== 'text') return []
      const family = familyOf(step.font, this.#font)
      if (!this.#ready.has(family)) {
        if (!fontIsReady(family))
          return [step.font && !isBuiltIn(step.font) ? { type: 'logo', mediaId: step.font } : { type: 'font' }]
        this.#ready.add(family)
      }
      const problem = this.#captions.problem(step)
      return problem ? [{ type: 'caption', id: step.id, message: problem.message }] : []
    })
  }

  /**
   * Throws DrawingLost unless the last frame drawn on this canvas is really there. A frame
   * drawn just after the graphics process stopped is blank, and at first nothing else shows it.
   */
  check(context: Context): void {
    if (!this.#lost && !this.#witness.isContextLost() && !context.isContextLost()) {
      // A blank frame is see-through, and a finished one isn't, or only by 1 % where a blurred
      // background is enlarged. One pixel
      // is read through a canvas of its own: Chrome stops using the graphics card for a canvas
      // that is read often, and never uses it for very small ones.
      const probe = newCanvas(PROBE, PROBE)
      probe.drawImage(context.canvas, 0, 0, 1, 1, 0, 0, 1, 1)
      const there = probe.getImageData(0, 0, 1, 1).data[3]! > 127
      free(probe)
      if (there) return
    }
    this.#lost = true
    throw new DrawingLost()
  }

  /**
   * Draws finished frame `n` over the whole canvas, which may be smaller than the video. Its
   * `picture` is frame `plan.frameAt(n).sourceFrame` of the recording, at its full size; get it
   * with `Recording.heldFrames`, because that number may be past the recording's end.
   *
   * Throws NotReady, having drawn nothing, if something is missing; and DrawingLost, after
   * which the frame has to be drawn again by a new Painter.
   */
  draw(context: Context, n: number, picture: Picture): void {
    // Types say so too, but a missing picture must never become a black or repeated frame.
    if (!picture) throw new TypeError(`no picture for frame ${n}: get it with Recording.heldFrames`)
    const { steps } = this.#plan.frameAt(n)
    const { canvas } = context
    if (this.#lost || this.#witness.isContextLost() || context.isContextLost()) {
      this.#lost = true
      throw new DrawingLost()
    }
    // All of it before anything is drawn, so that no half a frame is left behind.
    const problems = this.#problemsIn(steps)
    if (problems.length) throw new NotReady(problems)
    this.#scale = canvas.width / this.#plan.width
    context.save()
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    try {
      this.#paint(context, steps, picture, filling(whole(this.#plan), whole(canvas)), whole(canvas), n)
    } finally {
      context.restore()
    }
  }

  /** Draws the picture after these steps at a place on the canvas, as far as it is `visible`. */
  #paint(context: Context, steps: readonly Step[], picture: Picture, place: Place, visible: Box,
    n: number, filter = 'none'): void {
    if (!visible.width || !visible.height) return
    const step = steps.at(-1)
    if (!step) {
      drawPicture(context, picture, place, visible, filter)
      return
    }
    const before = steps.slice(0, -1)
    const size = sizeAfter(before) ?? evenSize(sizeOf(picture))
    const paint = (at: Place, box: Box) => this.#paint(context, before, picture, at, box, n, filter)
    switch (step.type) {
      case 'crop': paint(filling(step.from, on(place, whole(step))), visible); break
      case 'shake': paint(filling(step.from, on(place, whole(size))), visible); break
      case 'fit': {
        dim(context, 0, visible)
        const box = on(place, step.picture)
        paint(filling(whole(size), box), cropped(box, visible))
        break
      }
      case 'blur': {
        this.#backdrop.draw(context, step, on(place, whole(step)), visible,
          (small, at, box) => this.#paint(small, before, picture, at, box, n))
        const box = on(place, step.front)
        paint(filling(whole(size), box), cropped(box, visible))
        break
      }
      case 'text':
        paint(place, visible)
        this.#captions.draw(context, step, place, visible, this.#scale)
        break
      case 'logo': {
        paint(place, visible)
        const image = this.#images.get(step.mediaId)!
        drawLogo(context, image, step, place, visible)
        break
      }
      case 'fade':
        paint(place, visible)
        dim(context, step.brightness, visible)
        break
      case 'black-and-white':
        if (before.every(onlyMoves)) {
          this.#paint(context, before, picture, place, visible, n, GRAY)
        } else {
          paint(place, visible)
          takeColorOut(context, visible)
        }
        break
      case 'vhs':
        paint(place, visible)
        this.#tape.draw(context, step.strength, place, on(place, whole(size)), visible, n)
        break
    }
  }

  /** Frees what was kept. */
  close(): void {
    this.#captions.close()
    this.#backdrop.close()
    this.#tape.close()
    free(this.#witness)
  }
}

/** The size of the picture after some steps, or null if none of them says. */
function sizeAfter(steps: readonly Step[]): Size | null {
  return steps.findLast((step): step is Step & Size => 'width' in step) ?? null
}

function drawPicture(context: Context, picture: Picture, place: Place, visible: Box, filter: string): void {
  const { width, height } = sizeOf(picture)
  // Only the part that shows, so that nothing from outside a crop blends in at its edges.
  const x = Math.max(0, (visible.x - place.left) / place.across)
  const y = Math.max(0, (visible.y - place.top) / place.down)
  const right = Math.min(width, (visible.x + visible.width - place.left) / place.across)
  const bottom = Math.min(height, (visible.y + visible.height - place.top) / place.down)
  context.filter = filter
  context.drawImage(picture, x, y, right - x, bottom - y,
    visible.x, visible.y, visible.width, visible.height)
  context.filter = 'none'
}
