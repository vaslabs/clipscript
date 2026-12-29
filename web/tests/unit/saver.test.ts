import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { newProject, type Project } from '../../src/model/project.ts'
import { Saver, type SaveState } from '../../src/store/saver.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setUp(save: (project: Project) => Promise<void>) {
  const states: SaveState[] = []
  return { states, saver: new Saver(save, (state) => states.push(state)) }
}

test('is stored within half a second, with only the newest of several quick changes', async () => {
  const stored: string[] = []
  const { saver, states } = setUp(async (project) => { stored.push(project.name) })
  saver.change(newProject('one'))
  saver.change(newProject('two'))
  expect(saver.unsaved).toBe(true)
  await vi.advanceTimersByTimeAsync(499)
  expect(stored).toEqual(['two'])
  expect(states.at(-1)).toEqual({ kind: 'saved' })
  expect(saver.unsaved).toBe(false)
})

test('changes without a pause are stored while they go on', async () => {
  const stored: string[] = []
  const { saver } = setUp(async (project) => { stored.push(project.name) })
  for (let i = 0; i < 20; i++) {
    saver.change(newProject(String(i)))
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(stored.length).toBeGreaterThan(2)
})

test('a full disk is reported, the work is kept, and it is tried again', async () => {
  let full = true
  const stored: string[] = []
  const { saver, states } = setUp(async (project) => {
    if (full) throw new DOMException('no room', 'QuotaExceededError')
    stored.push(project.name)
  })
  saver.change(newProject('work'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(states.at(-1)).toEqual({ kind: 'failed', reason: "this browser's storage is full" })
  expect(saver.unsaved).toBe(true)
  full = false
  await vi.advanceTimersByTimeAsync(6000)
  expect(stored).toEqual(['work'])
  expect(states.at(-1)).toEqual({ kind: 'saved' })
})

test('a change made while saving is stored after it, never before', async () => {
  const stored: string[] = []
  let finish: () => void
  const { saver } = setUp((project) => new Promise((resolve) => {
    finish = () => { stored.push(project.name); resolve() }
  }))
  saver.change(newProject('first'))
  await vi.advanceTimersByTimeAsync(300)
  saver.change(newProject('second'))
  await vi.advanceTimersByTimeAsync(300)
  expect(stored).toEqual([])
  finish!()
  await vi.advanceTimersByTimeAsync(0)
  finish!()
  await vi.advanceTimersByTimeAsync(0)
  expect(stored).toEqual(['first', 'second'])
})
