import { type Page, test as base, expect } from '@playwright/test'
import { GRID, readNumber } from '../media.ts'

/** Everything a page did that Studio must never do. */
type Trouble = { errors: string[]; otherOrigins: string[] }

/** `test`, with a page that fails the test on any error, policy violation or outside request. */
export const test = base.extend<{ trouble: Trouble }>({
  trouble: [
    async ({ page, baseURL }, use) => {
      const trouble: Trouble = { errors: [], otherOrigins: [] }
      page.on('console', (message) => {
        // Chrome reports policy violations as console errors, also from workers.
        if (message.type() === 'error') trouble.errors.push(message.text())
      })
      page.on('pageerror', (error) => trouble.errors.push(String(error)))
      page.on('requestfailed', (request) => {
        const reason = request.failure()?.errorText
        // A player that jumps drops the part of the file it was reading.
        if (request.url().startsWith('blob:') && reason === 'net::ERR_ABORTED') return
        trouble.errors.push(`${request.url()}: ${reason}`)
      })
      const home = new URL(baseURL!).origin
      page.context().on('request', (request) => {
        const { protocol, origin } = new URL(request.url())
        if (protocol !== 'blob:' && protocol !== 'data:' && origin !== home)
          trouble.otherOrigins.push(request.url())
      })
      await use(trouble)
      expect(trouble).toEqual({ errors: [], otherOrigins: [] })
    },
    { auto: true },
  ],
})

/** Opens a file in the proof page and waits until it can be used. */
export async function open(page: Page, path: string) {
  await page.goto('./proof.html')
  await page.getByLabel('Open a recording').setInputFiles(path)
  await expect(page.getByRole('status')).toHaveText(/^Ready/)
}

/** The number in the picture a <video> or <canvas> is showing. */
export async function numberIn(page: Page, selector: string): Promise<number> {
  const squares = await page.locator(selector).evaluate((element, grid) => {
    const source = element as HTMLVideoElement | HTMLCanvasElement
    const small = new OffscreenCanvas(grid.width * 20, grid.height * 20)
    const context = small.getContext('2d')!
    context.drawImage(source, 0, 0, small.width, small.height)
    return Array.from({ length: grid.width * grid.height }, (_, i) => {
      const x = (i % grid.width) * 20 + 10
      const y = Math.floor(i / grid.width) * 20 + 10
      return context.getImageData(x, y, 1, 1).data[1]!
    })
  }, GRID)
  return readNumber(squares)
}

/** Moves the player and waits until it has got there. */
export async function seek(page: Page, time: number) {
  await page.locator('video').evaluate(async (element, to) => {
    const video = element as HTMLVideoElement
    const seeked = new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }))
    video.currentTime = to
    await seeked
  }, time)
}

export { expect }
