import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { contentSecurityPolicy } from './csp.ts'

const ENCODER = 'node_modules/@mediabunny/aac-encoder/licenses/ffmpeg'
/** Served as .txt, which every browser shows instead of downloading. */
const LICENCES = {
  'licence-clipscript.txt': '../LICENSE',
  'licence-montserrat.txt': '../assets/fonts/Montserrat-OFL.txt',
  'licence-opensans.txt': '../assets/fonts/OpenSans-OFL.txt',
  'licence-firasans.txt': '../assets/fonts/FiraSans-OFL.txt',
  'licence-comicrelief.txt': '../assets/fonts/ComicRelief-OFL.txt',
  'licence-literata.txt': '../assets/fonts/Literata-OFL.txt',
  'licence-pressstart2p.txt': '../assets/fonts/PressStart2P-OFL.txt',
  'licence-ffmpeg.txt': `${ENCODER}/COPYING.LGPLv2.1`,
  'licence-ffmpeg-notes.txt': `${ENCODER}/LICENSE.md`,
}

/** Licences that must travel with the app: its own, the fonts', and FFmpeg's. */
const licences: Plugin = {
  name: 'licences',
  generateBundle() {
    for (const [fileName, path] of Object.entries(LICENCES)) {
      const source = readFileSync(new URL(path, import.meta.url))
      this.emitFile({ type: 'asset', fileName, source })
    }
  },
}

export default defineConfig(({ mode }) => ({
  base: '/clipscript/',
  // A missing file is a 404, as on GitHub Pages, rather than the page again.
  appType: 'mpa',
  build: {
    target: 'es2023',
    license: { fileName: 'licences.txt' },
    // Only for tests, in a folder of its own: a bare page that reads and writes video.
    ...(mode === 'proof' ? { outDir: 'dist-proof', rolldownOptions: { input: 'proof.html' } } : {}),
  },
  plugins: [contentSecurityPolicy(), licences],
  test: { include: ['tests/{unit,reference}/**/*.test.ts'] },
}))
