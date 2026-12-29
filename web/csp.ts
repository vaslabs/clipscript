import type { Plugin } from 'vite'

/**
 * What the built page may load. It can't load from or send to another site in the background.
 *
 * A worker loaded from a file of its own would not be covered, because this is a tag in the page
 * and GitHub Pages can't send it as a header. A worker made from a blob is. So workers are
 * imported with `?worker&inline`, and anything else stops the build.
 */
export const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  'media-src blob:',
  "worker-src 'self' blob:",
  "connect-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/** Adds the policy to the built page only: the development server needs inline scripts. */
export function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    generateBundle(_options, bundle) {
      // Vite writes workers as extra files, while all other scripts are chunks.
      const worker = Object.values(bundle)
        .find((file) => file.type === 'asset' && /\.m?js$/.test(file.fileName))
      if (worker) this.error(`${worker.fileName}: import workers with ?worker&inline, see csp.ts`)
    },
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY },
        injectTo: 'head-prepend',
      },
    ],
  }
}
