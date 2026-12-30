/** What the finished clip on screen needs. It is loaded the first time that someone asks for it. */
import FONT from '../../../assets/fonts/Montserrat-Bold.otf?url'
import type { Id, Position } from '../model/project.ts'
import { canvasMeasure, layoutCaption } from '../render/caption.ts'
import { loadCaptionFont, newCanvas } from '../render/effects.ts'
import type { Box, RenderPlan } from '../render/plan.ts'

export { Preview } from '../render/preview.ts'
export { openMusic } from '../render/sound.ts'

export async function fontBytes(): Promise<ArrayBuffer> {
  const answer = await fetch(FONT)
  if (!answer.ok) throw new Error("the caption font can't be loaded")
  return answer.arrayBuffer()
}
export const loadFont = async (): Promise<string> => loadCaptionFont(await fontBytes())

/** Where a part of the picture went when `from` was scaled to `to`. */
const moved = (box: Box, from: Box, to: Box): Box => {
  const [across, down] = [to.width / from.width, to.height / from.height]
  return { x: to.x + (box.x - from.x) * across, y: to.y + (box.y - from.y) * down,
    width: box.width * across, height: box.height * down }
}

/** The texts on a frame and where they are, as shares of the picture. The top one comes last. */
export function textsOn(plan: RenderPlan, n: number, font: string): { id: Id; box: Box }[] {
  const measure = canvasMeasure(newCanvas(1, 1), font)
  let found: { id: Id; box: Box }[] = []
  let size = { width: plan.width, height: plan.height }
  for (const step of plan.frameAt(n).steps) {
    if (step.type === 'text')
      found.push({ id: step.id, box: layoutCaption(step, step.width, step.height, measure) })
    // What comes after a text also moves it.
    const whole = { x: 0, y: 0, ...size }
    const after = 'width' in step ? { x: 0, y: 0, width: step.width, height: step.height } : whole
    const [from, to] = step.type === 'crop' ? [step.from, after]
      : step.type === 'blur' ? [whole, step.front]
      : step.type === 'fit' ? [whole, step.picture] : [whole, whole]
    if (from !== to) found = found.map(({ id, box }) => ({ id, box: moved(box, from, to) }))
    size = after
  }
  return found.map(({ id, box }) => ({ id, box: { x: box.x / plan.width, y: box.y / plan.height,
    width: box.width / plan.width, height: box.height / plan.height } }))
}

/** Where one of them would be at another position. */
export function textAt(plan: RenderPlan, n: number, font: string, id: Id, position: Position): Box | undefined {
  const frame = plan.frameAt(n)
  const steps = frame.steps.map((one) => one.type === 'text' && one.id === id ? { ...one, position } : one)
  return textsOn({ ...plan, frameAt: () => ({ ...frame, steps }) }, n, font).find((one) => one.id === id)?.box
}
