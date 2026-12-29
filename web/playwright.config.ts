import { defineConfig } from '@playwright/test'

const page = 'http://localhost:4173/clipscript/'
/** The bare page that proves the media path. It is built apart, so it is never deployed. */
const proof = 'http://localhost:4174/clipscript/proof.html'
const PROOF_TESTS = /(media|big-file)\.spec\.ts/

export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  // Room for slower machines, such as GitHub's.
  timeout: 60_000,
  workers: 3,
  forbidOnly: !!process.env['CI'],
  reporter: 'list',
  // Playwright's own Chromium lacks H.264 and AAC, so the installed Chrome is used.
  use: { baseURL: page, channel: 'chrome' },
  projects: [
    { name: 'studio', testIgnore: PROOF_TESTS },
    { name: 'proof', testMatch: PROOF_TESTS, use: { baseURL: proof } },
  ],
  // The built page, as it is deployed, not the development server.
  webServer: [
    {
      command: 'npm run build && npm run preview -- --port 4173 --strictPort',
      url: page,
      reuseExistingServer: false,
    },
    {
      command: 'npm run build -- --mode proof && '
        + 'npm run preview -- --mode proof --port 4174 --strictPort',
      url: proof,
      reuseExistingServer: false,
    },
  ],
})
