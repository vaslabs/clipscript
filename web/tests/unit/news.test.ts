import { expect, test } from 'vitest'
import { retimePart } from '../../src/model/edit.ts'
import type { Effect } from '../../src/model/project.ts'
import { textNews } from '../../src/ui/news.ts'
import { part, projectWith, text } from './samples.ts'

/** What is said when the first of two cuts gets a second shorter. */
function news(...finish: Effect[]): string {
  const before = projectWith([{ id: 'c', name: 'C', parts: [part('p', 1, 5), part('q', 6, 9)], finish }])
  return textNews(before, retimePart(before, 'c', 'p', { end: 4 }), 'c')
}
const range = { start: 5, end: 6 }

test('timed effects of the whole clip may now be on another picture', () => {
  expect(news(text('t', 'Hi', { range }))).toBe(' “Hi” still starts at 00:05 in the clip.')
  expect(news({ id: 'm', type: 'mute', range })).toBe(' Mute still starts at 00:05 in the clip.')
  expect(news({ id: 'm', type: 'mute', range }, text('t', 'Hi', { range })))
    .toBe(' 2 effects on the whole clip still start at the same times.')
  expect(news({ id: 'm', type: 'mute' })).toBe('')
  expect(news({ id: 'm', type: 'mute', range: { start: 1, end: 2 } })).toBe('')
})
