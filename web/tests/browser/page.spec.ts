import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { expect, test } from './fixtures.ts'

test('the page loads without errors or outside requests', async ({ page }) => {
  const scripts: Promise<Buffer>[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response.body())
  })
  const response = await page.goto('./', { waitUntil: 'networkidle' })
  expect(response?.status()).toBe(200)
  await expect(page).toHaveTitle('Clipscript Studio')
  await expect(page.getByRole('button', { name: 'Open a recording' })).toBeVisible()

  // The plan allows 250 KB for the first load; the sound encoder isn't part of it.
  const sizes = (await Promise.all(scripts)).map((body) => gzipSync(body).length)
  expect(sizes.length).toBeGreaterThan(0)
  const total = sizes.reduce((a, b) => a + b, 0)
  console.log(`first load: ${total} bytes of compressed JavaScript`)
  expect(total).toBeLessThan(250_000)
})

test('the licences and exact sources can be reached from the page', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Clipscript Studio' }).click()
  await page.getByRole('menuitem', { name: 'About and licences' }).click()
  const about = page.getByRole('dialog', { name: 'About Clipscript Studio' })
  for (const [link, words] of [
    ['MIT licence', 'Vasilis Nicolaou'],
    ['Montserrat', 'The Montserrat.Git Project Authors'],
    ['Open Sans', 'The Open Sans Project Authors'],
    ['LGPL text', 'GNU LESSER GENERAL PUBLIC LICENSE'],
    ["FFmpeg's licence notes", 'Most files in FFmpeg are under'],
    ['Licences of everything else inside', 'Mozilla Public License'],
  ] as const) {
    const opening = page.waitForEvent('popup')
    await about.getByRole('link', { name: link }).click()
    const file = await opening
    await expect(file.locator('body')).toContainText(words)
    await file.close()
  }
  // Other sites are never opened by a test. Their addresses name the exact versions.
  const outside = await about.locator('a[href^="https:"]').evaluateAll((links) =>
    links.map((one) => one.getAttribute('href')))
  expect(outside).toEqual([
    'https://github.com/vaslabs/clipscript',
    'https://github.com/Vanilagy/mediabunny/tree/v1.66.8',
    'https://github.com/Vanilagy/mediabunny/tree/v1.66.8/packages/aac-encoder',
    'https://github.com/FFmpeg/FFmpeg/tree/60a2818f76dcd1fee3155b1791304af104a0fc1b',
  ])
  const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect([dependencies.mediabunny, dependencies['@mediabunny/aac-encoder']])
    .toEqual(['1.66.8', '1.66.8'])
})

test('the page cannot contact another site', async ({ page, trouble }) => {
  await page.goto('./')
  const outcome = await page.evaluate(async () => {
    const violation = new Promise<string>((resolve) =>
      document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective)),
    )
    const sent = await fetch('https://example.com/').then(
      () => true,
      () => false,
    )
    return { sent, directive: await violation }
  })
  expect(outcome).toEqual({ sent: false, directive: 'connect-src' })
  // The attempt above is meant to be reported. Nothing else may be.
  expect(trouble.errors.every((text) => text.includes('https://example.com/'))).toBe(true)
  trouble.errors.length = 0
})
