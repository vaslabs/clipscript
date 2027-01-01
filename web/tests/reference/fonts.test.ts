/** The fonts for texts have to be the same ones, read in the same way, as on the command line. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { FONT_NAMES, FONT_SCALES, FONTS } from '../../src/model/fonts.ts'
import { readCharacters } from '../../src/render/characterTable.ts'
import { ROOT, tool } from './command-line.ts'

test('the same fonts, with the same characters', async () => {
  const { ok, output } = await tool('run-python.sh', ['-c', `import json
from pipeline.fonts import FONTS, characters
print(json.dumps({name: [font.label, font.scale, font.file, sorted(characters(font.path))] for name, font in FONTS.items()}))`])
  expect(ok, output).toBe(true)
  const { montserrat: _, ...python } = JSON.parse(output) as Record<string, [string, number, string, number[]]>
  expect(Object.keys(python)).toEqual([...FONTS])
  for (const font of FONTS) {
    const [label, scale, file, codes] = python[font]!
    expect([FONT_NAMES[font], FONT_SCALES[font]]).toEqual([label, scale])
    const bytes = new Uint8Array(readFileSync(join(ROOT, 'assets/fonts', file))).buffer
    expect([...readCharacters(bytes)].toSorted((a, b) => a - b), font).toEqual(codes)
  }
}, 60_000)
