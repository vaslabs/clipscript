import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { build } from 'vite'
import { contentSecurityPolicy, POLICY } from '../../csp.ts'

let root: string
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'studio-')) })
afterAll(() => rmSync(root, { recursive: true, force: true }))

test('the policy is the one in the plan', () => {
  expect(POLICY).toBe(
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' blob: data:; media-src blob:; worker-src 'self' blob:; connect-src 'self' blob:; " +
      "object-src 'none'; base-uri 'none'; form-action 'none'",
  )
})

/** Builds a page that starts a worker in the given way. */
function buildWith(script: string) {
  writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.ts"></script>')
  writeFileSync(join(root, 'task.ts'), 'postMessage(1)')
  writeFileSync(join(root, 'main.ts'), script)
  return build({
    root, configFile: false, logLevel: 'silent', build: { write: false },
    plugins: [contentSecurityPolicy()],
  })
}

test('a worker in a file of its own, which the policy would not cover, stops the build', async () => {
  const refusal = 'worker&inline'
  await expect(buildWith("import Task from './task.ts?worker&inline'; new Task()")).resolves.toBeDefined()
  await expect(buildWith("import Task from './task.ts?worker'; new Task()")).rejects.toThrow(refusal)
  await expect(buildWith("new Worker(new URL('./task.ts', import.meta.url), { type: 'module' })"))
    .rejects.toThrow(refusal)
})
