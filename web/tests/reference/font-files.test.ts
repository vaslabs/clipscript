/** Both tools refuse the same font files, for the same reasons, and quickly. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fontProblem, MAX_FONT } from '../../src/render/characterTable.ts'
import { ROOT, temporaryFolder, tool } from './command-line.ts'

test('font files that are refused, and rare ones that are not', async () => {
  const folder = temporaryFolder()
  folder.make()
  try {
    const { ok, output } = await tool('run-python.sh', ['-c', `import json, sys
from pathlib import Path
from pipeline.fonts import FontError, check_file
from tests.font_files import BAD, FINE
found = []
files = {name: data for name, (data, _) in BAD.items()} | FINE
for i, (name, data) in enumerate(files.items()):
    path = Path(sys.argv[1]) / f"{i}.ttf"
    path.write_bytes(data)
    try:
        check_file(path)
        found.append([name, None])
    except FontError as error:
        found.append([name, str(error).removeprefix(path.name + " ")])
print(json.dumps(found))`, folder.path])
    expect(ok, output).toBe(true)
    const python = JSON.parse(output) as [string, string | null][]
    expect(python.length).toBeGreaterThan(12)
    const start = performance.now()
    const ours = python.map(([name], i) =>
      [name, fontProblem(new Uint8Array(readFileSync(join(folder.path, `${i}.ttf`))).buffer)])
    expect(ours).toEqual(python)
    expect(performance.now() - start).toBeLessThan(5000)
  } finally { folder.remove() }
}, 60_000)

test('our own fonts could be used, and there is a limit to the size', () => {
  for (const name of ['Montserrat-Bold.otf', 'ComicRelief-Bold.ttf', 'Literata-Bold.ttf', 'PressStart2P-Regular.ttf'])
    expect(fontProblem(new Uint8Array(readFileSync(join(ROOT, 'assets/fonts', name))).buffer)).toBeNull()
  expect(fontProblem(new ArrayBuffer(MAX_FONT + 1))).toBe('is over 20 MB')
})
