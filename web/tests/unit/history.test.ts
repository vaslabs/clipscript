import { expect, test } from 'vitest'
import { History } from '../../src/model/history.ts'
import type { Project } from '../../src/model/project.ts'
import { projectWith } from './samples.ts'

const named = (name: string): Project => ({ ...projectWith([]), name })

test('undo and redo', () => {
  const history = new History(named('a'))
  expect([history.canUndo, history.canRedo]).toEqual([false, false])
  history.push(named('b'))
  history.push(named('c'))
  expect(history.undo().name).toBe('b')
  expect(history.undo().name).toBe('a')
  expect(history.undo().name).toBe('a')
  expect(history.redo().name).toBe('b')
  expect([history.canUndo, history.canRedo]).toEqual([true, true])
  history.push(named('d'))
  expect(history.canRedo).toBe(false)
  expect(history.redo().name).toBe('d')
})

test('keeps 200 steps', () => {
  const history = new History(named('0'))
  for (let i = 1; i <= 250; i++) history.push(named(`${i}`))
  let steps = 0
  while (history.canUndo) { history.undo(); steps++ }
  expect(steps).toBe(200)
  expect(history.present.name).toBe('50')
})

test('quick changes to one field are one step', () => {
  const history = new History(named(''))
  history.push(named('S'), 'words', 0)
  history.push(named('Sk'), 'words', 600)
  history.push(named('Ski'), 'words', 1200)
  expect(history.undo().name).toBe('')
  expect(history.redo().name).toBe('Ski')
})

test('slow changes, other fields and unnamed changes are their own steps', () => {
  const history = new History(named('a'))
  history.push(named('b'), 'words', 0)
  history.push(named('c'), 'words', 5000)
  history.push(named('d'), 'color', 5001)
  history.push(named('e'), undefined, 5002)
  history.push(named('f'), undefined, 5003)
  expect(['e', 'd', 'c', 'b', 'a'].map(() => history.undo().name)).toEqual(['e', 'd', 'c', 'b', 'a'])
})

test('typing after an undo starts a new step', () => {
  const history = new History(named('a'))
  history.push(named('b'), 'words', 0)
  history.push(named('c'), 'color', 1)
  history.undo()
  history.push(named('d'), 'words', 2)
  expect(history.undo().name).toBe('b')
})

test('no change is no step', () => {
  const history = new History(named('a'))
  history.push(history.present)
  expect(history.canUndo).toBe(false)
})
