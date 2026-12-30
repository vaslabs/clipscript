import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it("never uses the browser's window for saving, which empties an existing file", () => {
  const folder = join(import.meta.dirname, '../../src')
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((one) => /\.tsx?$/.test(one))
  expect(files.length).toBeGreaterThan(40)
  expect(files.filter((one) => /showSaveFilePicker/i.test(readFileSync(join(folder, one), 'utf8')))).toEqual([])
})
