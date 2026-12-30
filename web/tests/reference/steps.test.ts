import { expect, test } from 'vitest'
import { MADE_BY_CUTS, STEPS } from '../../src/model/steps.ts'
import { tool } from './command-line.ts'

/**
 * If this fails, the command line has a step that Studio doesn't know, or the other way round.
 * Add it to STEPS, or to NOT_SUPPORTED with the reason.
 */
const NOT_SUPPORTED: Record<string, string> = {}

test('Studio knows every step of the command line', async () => {
  const { ok, output } = await tool('steps.sh', [])
  expect(ok, output).toBe(true)
  const steps = [...output.matchAll(/^\(([a-z][a-z0-9-]*)[ )]/gm)].map((match) => match[1]!)
  expect(steps).toContain('fade-out')
  const known = [...STEPS.map((one) => one.type), ...MADE_BY_CUTS, ...Object.keys(NOT_SUPPORTED)]
  expect(steps.toSorted()).toEqual(known.toSorted())
})
