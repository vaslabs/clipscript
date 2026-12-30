/** What the tests of the finished clip on screen share. */
import type { Page } from '@playwright/test'
import { GRID, readNumber } from '../media.ts'

export const switchTo = (page: Page, name: 'Recording' | 'Finished clip') =>
  page.getByRole('group', { name: 'What the picture shows' }).getByRole('button', { name })
export const picture = (page: Page) => page.getByRole('img', { name: 'Finished clip' })
export const clipClock = (page: Page) => page.getByLabel('Clip time. Type to jump')
/** The other clock, while the finished clip is shown. */
export const inRecording = (page: Page) => page.getByTestId('in-recording')

/** The number in the picture made by `makeRecording`, or null if it can't be read. */
export async function clipNumber(page: Page): Promise<number | null> {
  const squares = await picture(page).evaluate((element, grid) => {
    const small = new OffscreenCanvas(grid.width * 20, grid.height * 20)
    const context = small.getContext('2d')!
    context.drawImage(element as HTMLCanvasElement, 0, 0, small.width, small.height)
    return Array.from({ length: grid.width * grid.height }, (_, i) =>
      context.getImageData((i % grid.width) * 20 + 10, Math.floor(i / grid.width) * 20 + 10, 1, 1).data[1]!)
  }, GRID)
  try { return readNumber(squares) } catch { return null }
}

/** Where pixels of a color are: how many, and the middle of them, as shares of the picture. */
export function colored(page: Page, [r, g, b]: [number, number, number]) {
  return picture(page).evaluate((element, wanted) => {
    const canvas = element as HTMLCanvasElement
    const { width, height } = canvas
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
    let [count, x, y] = [0, 0, 0]
    for (let i = 0; i < data.length; i += 4) {
      if (wanted.some((value, k) => Math.abs(data[i + k]! - value) > 60)) continue
      count++
      x += i / 4 % width
      y += Math.floor(i / 4 / width)
    }
    return { count, x: x / count / width, y: y / count / height, width, height }
  }, [r, g, b])
}

export const YELLOW: [number, number, number] = [255, 212, 0]

/** The picture is in the middle of the room for it. Between shares of it and pixels of the page. */
export async function onPicture(page: Page) {
  const box = (await picture(page).boundingBox())!
  const { width: w, height: h } = await colored(page, YELLOW)
  const scale = Math.min(box.width / w, box.height / h)
  const [width, height] = [w * scale, h * scale]
  const [left, top] = [box.x + (box.width - width) / 2, box.y + (box.height - height) / 2]
  return {
    point: (x: number, y: number) => [left + x * width, top + y * height] as const,
    share: (x: number, y: number) => ({ x: (x - left) / width, y: (y - top) / height }),
  }
}
