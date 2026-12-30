/**
 * People doing ordinary things in any order. A simple list of what should be there is kept beside
 * the page, and after every step the page, what is stored, and the script must all agree with it,
 * and the real check.sh must find the script fine.
 *
 *   npm run test:browser -- journey-random                       two short journeys and a session
 *   JOURNEYS=long npm run test:browser -- journey-random         12 long journeys
 *   JOURNEY_SEED=7 JOURNEY_STEPS=80 npm run test:browser -- journey-random    one again
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { run } from '../media.ts'
import { tool } from '../reference/command-line.ts'
import { randomNumbers } from '../reference/random.ts'
import { clock, cuts, cutTimes, expectSaved, press } from './editor.ts'
import {
  add, chooseWhole, effects, makePicture, makeTone, names as effectNames, openRow, panel, row, type,
} from './effecting.ts'
import { expect, test } from './fixtures.ts'

const LONG = process.env['JOURNEYS'] === 'long'
const ONLY = process.env['JOURNEY_SEED']
const SEEDS = ONLY ? [Number(ONLY)] : Array.from({ length: LONG ? 12 : 2 }, (_, i) => i + 1)
const STEPS = Number(process.env['JOURNEY_STEPS'] ?? (LONG ? 150 : 30))
const FILES = ['match.mkv', 'second half.mp4']
const FRAMES = 30 * 60
test.describe.configure({ timeout: LONG || ONLY ? 600_000 : 60_000 })
test.use({ actionTimeout: 10_000 })

let folder: string
test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'studio-random-'))
  for (const name of FILES) {
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=60:d=30',
      '-f', 'lavfi', '-i', 'sine=d=30', '-pix_fmt', 'yuv420p',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', join(folder, name)])
  }
  makeTone(folder, 'song (1).wav', 3)
  makePicture(folder, 'badge.png', 'red')
})
test.afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** Chrome's picker can't be clicked by a test, so it answers with files kept in the page. */
async function setUp(page: Page) {
  await page.addInitScript(() => Object.assign(window, {
    showSaveFilePicker: undefined,
    showOpenFilePicker: async () => {
      const root = await navigator.storage.getDirectory()
      return [await root.getFileHandle(localStorage.getItem('test-pick')!)]
    },
  }))
  await page.goto('./')
  for (const name of [...FILES, 'song (1).wav', 'badge.png']) {
    await page.evaluate(async ([file, data]) => {
      const root = await navigator.storage.getDirectory()
      const out = await (await root.getFileHandle(file!, { create: true })).createWritable()
      await out.write(Uint8Array.from(atob(data!), (c) => c.charCodeAt(0)))
      await out.close()
    }, [name, readFileSync(join(folder, name)).toString('base64')])
  }
}
const pickNext = (page: Page, name: string) =>
  page.evaluate((file) => localStorage.setItem('test-pick', file), name)

// What should be there. Times are in milliseconds.

type Times = [start: number, end: number]
/** An effect as it is stored, but without ids, with file names, and times in milliseconds. */
type Fx = { type: string; range?: Times; [field: string]: unknown }
type Cut = { times: Times; effects: Fx[] }
type ClipState = { name: string; cuts: Cut[]; finish: Fx[] }
type State = { name: string; clips: ClipState[] }
type Work = { file: string; now: State; past: State[]; future: State[] }

/** When a frame starts, as scripts say it: whole milliseconds, never late. */
const at = (frame: number) => Math.floor(frame * 1000 / 60 + 1e-6)
const two = (value: number) => String(Math.floor(value)).padStart(2, '0')
const text = (ms: number) => {
  const rest = String(ms % 1000).padStart(3, '0').replace(/0+$/, '')
  return `${two(ms / 60_000)}:${two(ms / 1000 % 60)}${rest && `.${rest}`}`
}

/** As in the time boxes, always with milliseconds. */
const clockText = (ms: number) => `${text(ms - ms % 1000)}.${String(ms % 1000).padStart(3, '0')}`

/** The order in which new effects go in. */
const ORDER = ['denoise', 'volume', 'mute', 'slow', 'zoom', 'vertical', 'black-and-white', 'shake', 'vhs',
  'logo', 'text', 'music', 'fade-out']
function insert(list: Fx[], effect: Fx) {
  const place = list.findIndex((one) => ORDER.indexOf(one.type) > ORDER.indexOf(effect.type))
  list.splice(place < 0 ? list.length : place, 0, effect)
}

const NAMES: Record<string, string> = { denoise: 'Reduce noise', volume: 'Volume', mute: 'Mute', slow: 'Slow',
  zoom: 'Zoom', vertical: 'Vertical', 'black-and-white': 'Black and white', shake: 'Shake', vhs: 'Old tape',
  logo: 'Logo', text: 'Text', music: 'Music', 'fade-out': 'Fade out' }
/** What each is like when it is new. Text and shake in a cut also get times. */
const NEW: Record<string, Fx> = {
  denoise: { type: 'denoise', mode: 'gentle' }, volume: { type: 'volume', amount: 2 }, mute: { type: 'mute' },
  slow: { type: 'slow', factor: 0.5 }, zoom: { type: 'zoom', amount: 2, position: 'center' },
  'black-and-white': { type: 'black-and-white' }, shake: { type: 'shake', strength: 0.03 },
  vhs: { type: 'vhs', strength: 0.5 },
  logo: { type: 'logo', file: 'badge.png', size: 0.15, position: 'top-right' },
  text: { type: 'text', words: '', position: 'bottom', animation: 'pop', size: 'default', color: '#ffffff' },
  music: { type: 'music', file: 'song (1).wav', volume: 0.5 }, 'fade-out': { type: 'fade-out', length: 1 },
}
const IN_CUTS = ['text', 'slow', 'zoom', 'mute', 'volume', 'denoise', 'shake', 'black-and-white', 'vhs']
const IN_CLIPS = ['text', 'music', 'logo', 'fade-out', 'mute', 'volume', 'denoise', 'black-and-white', 'vhs']
const WORDS = ['Goal', 'say "hm"', 'a\\b', '; no (x)', 'Très bien', 'Ещё раз']

const quoted = (words: unknown) => `"${String(words).replace(/[\\"]/g, '\\$&')}"`
/** A line of the script, as the README describes the steps, or null for a text without words. */
function line(fx: Fx): string | null {
  const is = (field: string, usual: unknown) => fx[field] === usual ? '' : String(fx[field])
  const key = (field: string, usual: unknown) => is(field, usual) && `:${is(field, usual)}`
  const said: Record<string, () => string[]> = {
    denoise: () => [key('mode', 'gentle')], volume: () => [is('amount', null)], slow: () => [is('factor', null)],
    zoom: () => [is('amount', null), key('position', 'center')], vertical: () => [key('fit', 'center')],
    shake: () => ['[]', is('strength', 0.03)], vhs: () => [is('strength', 0.5)],
    logo: () => [quoted(fx['file']), is('size', 0.15), key('position', 'top-right')],
    text: () => [quoted(fx['words']), fx.range ? '[]' : '', key('position', 'bottom'),
      key('animation', 'pop'), key('size', 'default'), is('color', '#ffffff') && quoted(fx['color'])],
    music: () => [quoted(fx['file']), is('volume', null)], 'fade-out': () => [`${fx['length'] as number}s`],
  }
  if (fx.type === 'text' && !String(fx['words']).trim()) return null
  return `(${[fx.type, ...said[fx.type]?.() ?? []].filter(Boolean).join(' ')})`
}

const TIMES = /\[(\d+):([\d.]+) (\d+):([\d.]+)\]/g
/** Everything a script does, in order, with its times apart. */
function expectSteps(script: string, { cuts: list, finish }: ClipState) {
  const code = script.split('\n').slice(1).join('\n')
  const steps = [...code.matchAll(/\(((?!def|join|->|video)[a-z-]+(?:"(?:[^"\\]|\\.)*"|[^()"])*)\)/g)]
    .map(([all]) => all)
  const wanted = [...list.flatMap((one) => [{ type: 'cut', range: one.times }, ...one.effects]), ...finish]
    .filter((one) => one.type === 'cut' || line(one) !== null)
  expect(steps.map((step) => step.replace(TIMES, '[]'))).toEqual(wanted.map((one) => one.type === 'cut' ? '(cut [])' : line(one)))
  for (const [i, { range }] of wanted.entries()) {
    const found = [...steps[i]!.matchAll(TIMES)][0]?.slice(1).map(Number)
    expect(found === undefined).toBe(range === undefined)
    if (!found || !range) continue
    // They follow the exact frames of the cut, which can be up to a frame from what people see.
    expect(Math.abs((found[0]! * 60 + found[1]!) * 1000 - range[0]), steps[i]).toBeLessThan(17.7)
    expect(Math.abs((found[2]! * 60 + found[3]!) * 1000 - range[1]), steps[i]).toBeLessThan(17.7)
  }
}

/**
 * The cuts in a script, and how long it says each of them is. Its ends may be more exact than
 * the cut list's: it says when the last frame ends, wherever in that frame the cut does.
 */
function expectScript(script: string, wanted: readonly Times[]): number[] {
  const found = [...script.matchAll(/\(cut \[(\d+):([\d.]+) (\d+):([\d.]+)\]\)/g)].map((one) => {
    const [startMinutes, start, endMinutes, end] = one.slice(1).map(Number)
    return [(startMinutes! * 60 + start!) * 1000, (endMinutes! * 60 + end!) * 1000]
  })
  expect(found).toHaveLength(wanted.length)
  for (const [i, [start, end]] of wanted.entries()) {
    expect(found[i]![0], `start of cut ${i + 1} in the script`).toBeCloseTo(start, 3)
    expect(Math.abs(found[i]![1]! - end), `end of cut ${i + 1} in the script`).toBeLessThan(1000 / 60)
  }
  return found.map(([start, end]) => end! - start!)
}

/** Numbers that look random, and are the same for the same seed. */
function randomFrom(seed: number) {
  const next = randomNumbers(seed)
  const whole = (from: number, to: number) => from + Math.floor(next() * (to - from + 1))
  return { whole, one: <T>(list: readonly T[]) => list[whole(0, list.length - 1)]! }
}

const speedOf = ({ effects: list }: Cut) =>
  list.reduce((speed, one) => one.type === 'slow' ? speed * (one['factor'] as number) : speed, 1)
const lengthOf = (cut: Cut) => (cut.times[1] - cut.times[0]) / speedOf(cut)

class Journey {
  readonly works = new Map<string, Work>()
  id = ''
  readonly done: string[] = []
  /** The project before the last change, until the times that the change moved are known. */
  before: State | null = null
  lastField = ''
  checkedScript = ''
  readonly page: Page
  readonly random: ReturnType<typeof randomFrom>
  readonly seed: number
  constructor(page: Page, seed: number) {
    this.seed = seed
    this.page = page
    this.random = randomFrom(seed)
  }

  get work(): Work { return this.works.get(this.id)! }

  /** What the page has chosen. Which clip and cut that is, is only checked for being possible. */
  async here() {
    const label = await this.page.getByRole('button', { name: /^Clip: / }).getAttribute('aria-label')
    const name = /^Clip: (.*)\. Switch clip$/.exec(label!)![1]!
    const clip = this.work.now.clips.findIndex((one) => one.name === name)
    expect(clip, `the clip ${name} exists`).toBeGreaterThanOrEqual(0)
    const cut = await cuts(this.page).evaluateAll((all) =>
      all.findIndex((one) => one.querySelector('[aria-current=true]')))
    const state = this.work.now.clips[clip]!
    const whole = await this.page.getByRole('button', { name: /^Whole clip, / }).getAttribute('aria-current') === 'true'
    if (state.cuts.length) expect(cut >= 0 || whole, 'a cut or the whole clip is chosen').toBe(true)
    return { clip, cut, list: state.cuts.map((one) => one.times), state }
  }

  /** The same, with a cut chosen if there is any. */
  async cutHere() {
    const now = await this.here()
    if (now.cut >= 0 || !now.list.length) return now
    await cuts(this.page).nth(this.random.whole(0, now.list.length - 1)).getByRole('button').first().click()
    return this.here()
  }

  /** Removes a cut with the key: it was just chosen, or its row has the focus. */
  async deleteKey(cut: number) {
    const button = cuts(this.page).nth(cut).getByRole('button').first()
    if (this.random.whole(0, 1)) await button.focus()
    else {
      await button.click()
      await this.leaveList()
    }
    await press(this.page, 'Delete')
  }

  /** The effects of what is chosen, in a version of the project. */
  async effectsHere() {
    const { clip, cut, state } = await this.here()
    // Without cuts the panel is empty, though the clip keeps its effects for the next cut.
    return { clip, cut, list: !state.cuts.length ? [] : cut < 0 ? state.finish : state.cuts[cut]!.effects,
      in: (from: State) => cut < 0 ? from.clips[clip]!.finish : from.clips[clip]!.cuts[cut]!.effects }
  }

  /** `field`: quick changes of the same one are one step to undo, so this waits long enough. */
  async calm(field: string) {
    if (field === this.lastField) await this.page.waitForTimeout(1100)
    this.lastField = field
  }

  /**
   * Moves texts, shakes and fades as the page did when their cut or clip changed. What still fits
   * has to stay where it is. The rest has to be inside, and not longer than it was.
   */
  settle(after: Record<string, State>) {
    if (!this.before) return
    this.before = null
    const [mine, theirs] = [this.work.now, after[this.id]!]
    for (const [i, clip] of mine.clips.entries()) {
      const other = theirs.clips[i]
      const length = clip.cuts.reduce((sum, one) => sum + lengthOf(one), 0)
      clip.cuts.forEach((one, k) => this.settleList(one.effects, other?.cuts[k]?.effects, one.times))
      // The exact length can differ from the shown times by a frame for each cut.
      if (clip.cuts.length) this.settleList(clip.finish, other?.finish, [0, length], 17 * clip.cuts.length * 10)
    }
  }

  settleList(mine: Fx[], theirs: Fx[] | undefined, [start, end]: Times, unsure = 0) {
    for (const [i, one] of mine.entries()) {
      const now = theirs?.[i]
      if (now?.type !== one.type) return
      if (one.type === 'fade-out' && now['length'] !== one['length']) {
        expect(now['length'], 'a shorter fade').toBeLessThan(one['length'] as number)
        expect((one['length'] as number) * 1000, 'only if it has to be').toBeGreaterThan(end - start - unsure - 1)
        one['length'] = now['length']
      }
      if (!one.range || !now.range || String(one.range) === String(now.range)) continue
      const fits = one.range[0] >= start && one.range[1] <= end - unsure
      expect(fits, `${one.type} at ${one.range} in ${start}, ${end} went to ${now.range}`).toBe(false)
      expect(now.range[0]).toBeGreaterThanOrEqual(start)
      expect(now.range[1]).toBeLessThanOrEqual(end + unsure)
      expect(now.range[1]).toBeGreaterThan(now.range[0])
      expect(now.range[1] - now.range[0]).toBeLessThanOrEqual(one.range[1] - one.range[0] + 1)
      one.range = now.range
    }
  }

  change(edit: (state: State) => void) {
    this.lastField = ''
    const next = structuredClone(this.work.now)
    edit(next)
    if (JSON.stringify(next) === JSON.stringify(this.work.now)) return
    this.before = this.work.now
    this.work.past.push(this.work.now)
    this.work.now = next
    this.work.future = []
  }

  async goTo(frame: number) {
    await clock(this.page).fill(((frame + 0.2) / 60).toFixed(3))
    await press(this.page, 'Enter')
    // Typed times go to the frame that is on screen then.
    await expect(clock(this.page)).toHaveValue(clockText(at(frame)))
  }

  async open(file: string) {
    await pickNext(this.page, file)
    await this.page.getByRole('main').getByRole('button', { name: 'Open a recording' }).click()
    await this.ready()
    if (!this.works.has(this.id)) {
      this.works.set(this.id, { file, past: [], future: [],
        now: { name: file.replace(/\.\w+$/, ''), clips: [{ name: 'Clip 1', cuts: [], finish: [] }] } })
    } else this.reopened()
  }

  async ready() {
    await expect(this.page.getByRole('button', { name: 'End cut' })).toBeVisible()
    this.id = new URL(this.page.url()).hash.slice(1)
  }

  /** Undo doesn't go back past opening. */
  reopened() { Object.assign(this.work, { past: [], future: [] }) }

  async home() {
    await this.page.getByRole('banner').getByRole('button').first().click()
    await this.page.getByRole('menuitem', { name: 'All projects' }).click()
    await expect(this.page.getByRole('main').getByRole('button', { name: 'Open a recording' })).toBeVisible()
  }

  async menu(item: string | RegExp, role: 'menuitem' | 'menuitemradio' = 'menuitem') {
    await this.page.getByRole('button', { name: /^Clip: / }).click()
    await this.page.getByRole(role, { name: item }).first().click()
  }

  async script(): Promise<string> {
    await this.page.getByRole('tab', { name: 'Script' }).click()
    const paper = this.page.getByRole('region', { name: 'Script' })
    // Without cuts there is only a sentence.
    const said = await paper.or(this.page.getByRole('tabpanel').getByText('has no cuts yet')).textContent()
    await this.page.getByRole('tab').first().click()
    return said!
  }

  async check() {
    const { page } = this
    await expectSaved(page)
    const kept = await stored(page)
    this.settle(kept)
    expect(kept).toEqual(Object.fromEntries([...this.works].map(([id, { now }]) => [id, now])))

    const { list, state, cut } = await this.here()
    expect(await cutTimes(page)).toEqual(list.map((one) => one.map(text).join(' – ')))
    if (list.length) {
      const chosen = cut < 0 ? state.finish : state.cuts[cut]!.effects
      expect(await effectNames(page)).toEqual(chosen.map((one) => NAMES[one.type]))
    }
    const script = await this.script()
    if (!list.length) {
      expect(script).toContain('has no cuts yet')
      return
    }
    const lengths = expectScript(script, list)
    expectSteps(script, state)
    const length = lengths.reduce((sum, one, i) => sum + one / speedOf(state.cuts[i]!), 0)
    // Shown in whole milliseconds, which may be one less than the exact ends add up to.
    const [minutes, seconds] = (await page.getByTestId('length').innerText()).split(':').map(Number)
    expect(Math.abs((minutes! * 60 + seconds!) * 1000 - length), 'the length shown').toBeLessThan(1.1)
    await this.commandLine(script, state, length)
  }

  /** The real check.sh, next to the files, if there is anything new to check. */
  async commandLine(script: string, state: ClipState, length: number) {
    if (script === this.checkedScript) return
    this.checkedScript = script
    const name = `check-${this.seed}.clj`
    writeFileSync(join(folder, name), script)
    const { ok, output } = await tool('check.sh', [name], folder)
    expect(ok, `${output}\n${script.slice(0, 3000)}`).toBe(true)
    const shape = state.cuts[0]!.effects.some((one) => one.type === 'vertical') ? '1080x1920' : '640x360'
    expect(output).toContain(`is fine: ${shape}, 60 fps`)
    const [, minutes, seconds] = / fps, (\d+):([\d.]+)/.exec(output)!
    expect(Math.abs((Number(minutes) * 60 + Number(seconds)) * 1000 - length), output).toBeLessThan(51)
  }

  // What people do. Each says what it did, or nothing if it isn't possible now.

  readonly actions: Record<string, () => Promise<string | void>> = {
    mark: async () => {
      const { clip, list } = await this.here()
      if (list.length >= 100) return
      const from = this.random.whole(0, FRAMES - 200)
      const to = from + this.random.whole(2, 180)
      await this.goTo(from)
      await press(this.page, 'i')
      if (this.random.whole(0, 3) === 0 && from > 10) {
        await this.goTo(from - 5)
        await press(this.page, 'o')
        await expect(this.page.getByRole('status')).toContainText('The end has to come after')
      }
      await this.goTo(to)
      await press(this.page, 'o')
      this.change((state) => {
        const all = state.clips[clip]!.cuts
        // A new cut has the shape of the last one.
        const shape = all.at(-1)?.effects.find((one) => one.type === 'vertical')
        all.push({ times: [at(from), at(to)], effects: shape ? [structuredClone(shape)] : [] })
      })
      return `${from} to ${to}`
    },
    trim: async () => {
      const { clip, cut, list } = await this.cutHere()
      if (!list.length) return
      const edge = this.random.whole(0, 1)
      const frame = this.random.whole(0, FRAMES - 10)
      if (this.unclear(list[cut]!, edge, at(frame))) return
      await this.goTo(frame)
      await press(this.page, edge ? ']' : '[')
      this.retimed(clip, cut, edge, at(frame))
      return `${edge ? 'end' : 'start'} of cut ${cut + 1} to ${frame}`
    },
    type: async () => {
      const { clip, cut, list } = await this.cutHere()
      if (!list.length) return
      const edge = this.random.whole(0, 1)
      const time = this.random.whole(0, 29_500)
      if (this.unclear(list[cut]!, edge, time)) return
      await this.page.getByLabel(edge ? 'End' : 'Start', { exact: true }).fill(text(time))
      await press(this.page, 'Enter')
      this.retimed(clip, cut, edge, time)
      return `${edge ? 'end' : 'start'} of cut ${cut + 1} to ${text(time)}`
    },
    nonsense: async () => {
      const { list } = await this.cutHere()
      if (!list.length) return
      const typed = this.random.one(['soon', '1:75', '-3', '', '99:00:00'])
      await this.page.getByLabel(this.random.one(['Start', 'End']), { exact: true }).fill(typed)
      await press(this.page, 'Enter')
      return typed
    },
    choose: async () => {
      const { list } = await this.here()
      if (!list.length) return
      const to = this.random.whole(0, list.length - 1)
      await cuts(this.page).nth(to).getByRole('button').first().click()
      expect((await this.here()).cut).toBe(to)
      return `cut ${to + 1}`
    },
    move: async () => {
      const { clip, cut, list } = await this.cutHere()
      const by = this.random.one([-1, 1])
      if (!list.length) return
      await press(this.page, by < 0 ? 'Alt+ArrowUp' : 'Alt+ArrowDown')
      if (list[cut + by]) this.moved(clip, cut, cut + by)
      return `cut ${cut + 1} by ${by}`
    },
    drag: async () => {
      const { clip, list } = await this.here()
      if (list.length < 2) return
      const [from, to] = [this.random.whole(0, list.length - 1), this.random.whole(0, list.length - 1)]
      if (from === to) return
      await cuts(this.page).nth(from).dragTo(cuts(this.page).nth(to))
      this.moved(clip, from, to)
      return `cut ${from + 1} to place ${to + 1}`
    },
    'drag an edge': async () => {
      const { clip, cut, list } = await this.cutHere()
      const edge = this.random.whole(0, 1)
      const handle = this.page.getByTestId('close-up').locator(edge ? '.hd.b' : '.hd.a')
      if (!list.length || !await handle.isVisible()) return
      const box = (await handle.boundingBox())!
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      await this.page.mouse.move(x, y)
      await this.page.mouse.down()
      await this.page.mouse.move(x + this.random.whole(-60, 60), y, { steps: 5 })
      await this.page.mouse.up()
      // Where the mouse ends up is the page's to say, but only this edge may have moved.
      const [start, end] = (await cutTimes(this.page))[cut]!.split(' – ').map((one) => {
        const [minutes, seconds] = one.split(':').map(Number)
        return Math.round((minutes! * 60 + seconds!) * 1000)
      })
      expect(edge ? start : end).toBe(list[cut]![edge ? 0 : 1])
      expect(end!).toBeGreaterThan(start!)
      this.change((state) => { state.clips[clip]!.cuts[cut]!.times = [start!, end!] })
      return `${edge ? 'end' : 'start'} of cut ${cut + 1}, to ${start} to ${end} ms`
    },
    delete: async () => {
      const { clip, cut, list } = await this.cutHere()
      if (!list.length) return
      if (this.random.whole(0, 1)) await this.deleteKey(cut)
      else await this.page.getByRole('button', { name: `Remove cut ${cut + 1}`, exact: true }).click()
      this.change((state) => { state.clips[clip]!.cuts.splice(cut, 1) })
      return `cut ${cut + 1}`
    },
    'delete after the right panel': async () => {
      const { list } = await this.here()
      if (!list.length) return
      const tabs = this.page.getByRole('tab')
      const did = this.random.one(['the script', 'a time', 'an effect'])
      if (did === 'the script') {
        await tabs.last().click()
        await this.page.getByRole('region', { name: 'Script' }).click()
      }
      if (did === 'a time') {
        // The time that is there already, so nothing changes.
        await this.cutHere()
        const start = this.page.getByLabel('Start', { exact: true })
        await start.fill(await start.inputValue())
        await press(this.page, 'Enter')
      }
      if (did === 'an effect') {
        if (!await effects(this.page).count()) return
        await effects(this.page).first().locator('.t').click()
      }
      await this.leaveList()
      // Nothing has the focus, and the last thing done was not about a cut: no cut may go.
      await press(this.page, 'Delete')
      await expect(this.page.getByRole('status')).toContainText('Nothing was removed.')
      expect(await cutTimes(this.page)).toHaveLength(list.length)
      if (did === 'the script') await tabs.first().click()
      return did
    },
    undo: async () => {
      const times = this.random.whole(1, 4)
      for (let i = 0; i < times; i++) {
        await press(this.page, 'Control+z')
        this.travel('past', 'future')
      }
      return `${times} times`
    },
    redo: async () => {
      const times = this.random.whole(1, 3)
      for (let i = 0; i < times; i++) {
        await press(this.page, 'Control+Shift+z')
        this.travel('future', 'past')
      }
      return `${times} times`
    },
    reload: async () => {
      const { cut, clip, list } = await this.cutHere()
      // Straight after a change, before it can have been stored in peace.
      if (list.length) {
        await this.deleteKey(cut)
        this.change((state) => { state.clips[clip]!.cuts.splice(cut, 1) })
      }
      await this.page.reload()
      await this.ready()
      this.reopened()
      return list.length ? `right after removing cut ${cut + 1}` : 'without cuts'
    },
    'add an effect': async () => {
      const whole = this.random.whole(0, 2) === 0
      if (!(await this.here()).list.length) return
      if (whole) await chooseWhole(this.page)
      else await this.cutHere()
      const { cut, list, in: listIn } = await this.effectsHere()
      if (list.length > 7) return
      const kind = this.random.one(whole ? IN_CLIPS : IN_CUTS)
      if (kind === 'logo') await pickNext(this.page, 'badge.png')
      if (kind === 'music') await pickNext(this.page, 'song (1).wav')
      await add(this.page, NAMES[kind]!)
      const repeated = kind === 'text' || kind === 'logo' || kind === 'music' || kind === 'shake'
      if (!repeated && list.some((one) => one.type === kind)) {
        await expect(this.page.getByRole('status')).toContainText('is here already')
        return `${kind}, which is there`
      }
      await expect(effects(this.page)).toHaveCount(list.length + 1)
      const added = structuredClone(NEW[kind]!)
      if (cut >= 0 && (kind === 'text' || kind === 'shake')) added.range = await this.newTimes(cut)
      if (kind === 'fade-out') added['length'] = await this.newFade()
      this.change((state) => insert(listIn(state), structuredClone(added)))
      if (kind !== 'text') return kind
      const words = this.random.one(WORDS)
      await this.page.getByRole('textbox', { name: 'Words' }).fill(words)
      await press(this.page, 'Enter')
      this.change((state) => { find(listIn(state), added)['words'] = words })
      return `text ${words}`
    },
    'change an effect': async () => {
      const { list, in: listIn } = await this.effectsHere()
      const index = this.random.whole(0, list.length - 1)
      const one = list[index]
      if (!one) return
      const only = list.filter(({ type: kind }) => kind === one.type).length === 1
      const settings: Record<string, [label: string, field: string, value: number, typed: string][]> = {
        slow: [['Speed, typed', 'factor', 0.8, '0.8'], ['Speed, typed', 'factor', 0.25, '0,25×']],
        zoom: [['Size, typed', 'amount', 1.5, '1.5'], ['Size, typed', 'amount', 3, '3×']],
        volume: [['Loudness, typed', 'amount', 0.5, '0.5'], ['Loudness, typed', 'amount', 4, '4']],
        vhs: [['Strength, typed', 'strength', 0.2, '20%']], shake: [['Strength, typed', 'strength', 0.05, '5']],
        music: [['Volume, typed', 'volume', 0.35, '35%']], logo: [['Width, typed', 'size', 0.3, '30']],
        'fade-out': [['Length, typed', 'length', 0.2, '0.2 s']],
      }
      const choices: Record<string, [name: string, field: string, value: string][]> = {
        zoom: [['Top left', 'position', 'top-left'], ['Right', 'position', 'right']],
        logo: [['Bottom', 'position', 'bottom']], denoise: [['Voices', 'mode', 'voice'], ['Strong', 'mode', 'strong']],
        text: [['Top', 'position', 'top'], ['Small', 'size', 'small'], ['Big', 'size', 'big'],
          ['Yellow', 'color', '#ffd400']],
      }
      if (!only) return
      const typed = settings[one.type] ?? []
      const chosen = choices[one.type] ?? []
      if (!typed.length && !chosen.length) return
      const which = this.random.whole(0, typed.length + chosen.length - 1)
      await openRow(this.page, NAMES[one.type]!)
      const [label, field, value, words] = [...typed, ...chosen][which]!
      await this.calm(`${one.type} ${field}`)
      if (words === undefined)
        await row(this.page, NAMES[one.type]!).getByRole('radio', { name: label, exact: true }).click()
      else await type(this.page, label, words)
      const last = this.lastField
      this.change((state) => { listIn(state)[index]![field] = value })
      this.lastField = last
      return `${one.type}: ${field} ${value}`
    },
    'time a text': async () => {
      const { clip, cut, list, in: listIn } = await this.effectsHere()
      const index = list.findIndex((one) => one.type === 'text')
      if (index < 0 || list.filter((one) => one.type === 'text').length > 1) return
      const [start, end] = cut < 0
        ? [0, Math.floor(this.work.now.clips[clip]!.cuts.reduce((sum, one) => sum + lengthOf(one), 0))]
        : this.work.now.clips[clip]!.cuts[cut]!.times
      if (end - start < 400) return
      await openRow(this.page, 'Text')
      await this.calm('text range')
      const open = row(this.page, 'Text')
      if (!list[index]!.range) {
        await open.getByRole('button', { name: 'Only a part' }).click()
        // Where it starts is the page's to say; it has to be inside.
        const range = await this.newTimes(cut)
        this.change((state) => { listIn(state)[index]!.range = range })
        return `a part, ${range}`
      }
      if (this.random.whole(0, 2) === 0) {
        await open.getByRole('button', { name: /^Whole / }).click()
        this.change((state) => { delete listIn(state)[index]!.range })
        return 'all the time'
      }
      // Its end, typed: somewhere after its start.
      const from = list[index]!.range![0]
      const to = this.random.whole(from + 100, Math.max(from + 100, end - 60))
      if (to > end - 60) return
      await type(this.page, 'Ends', text(to))
      this.change((state) => { listIn(state)[index]!.range = [from, to] })
      return `to ${text(to)}`
    },
    'reorder effects': async () => {
      const { list, in: listIn } = await this.effectsHere()
      if (list.length < 2) return
      const from = this.random.whole(0, list.length - 1)
      const by = this.random.one([-1, 1])
      const to = from + by
      const button = effects(this.page).nth(from).locator('.t')
      if (this.random.whole(0, 1)) {
        await button.focus()
        await press(this.page, by < 0 ? 'Alt+ArrowUp' : 'Alt+ArrowDown')
      } else {
        if (!list[to]) return
        if (await button.getAttribute('aria-expanded') === 'false') await button.click()
        await effects(this.page).nth(from)
          .getByRole('button', { name: by < 0 ? 'Apply earlier' : 'Apply later' }).click()
      }
      // The keys belong to the cuts again.
      await this.leaveList()
      if (!list[to]) return `${from + 1} by ${by}, where nothing is`
      this.change((state) => { listIn(state).splice(to, 0, ...listIn(state).splice(from, 1)) })
      return `${list[from]!.type} to ${to + 1}`
    },
    'remove an effect': async () => {
      const { list, in: listIn } = await this.effectsHere()
      if (!list.length) return
      const index = this.random.whole(0, list.length - 1)
      if (this.random.whole(0, 1)) {
        await effects(this.page).nth(index).locator('.t').focus()
        await press(this.page, 'Delete')
        await this.leaveList()
      } else await effects(this.page).nth(index).getByRole('button', { name: /^Remove / }).click()
      this.change((state) => { listIn(state).splice(index, 1) })
      return list[index]!.type
    },
    reshape: async () => {
      const { clip, list } = await this.here()
      if (!list.length) return
      await chooseWhole(this.page)
      const all = this.work.now.clips[clip]!.cuts.map((one) => one.effects.find(isVertical)?.['fit'])
      const options = ['Vertical', 'Original', ...all.includes(undefined) ? [] : ['Fill screen', 'Whole picture']]
      const to = this.random.one(options)
      await panel(this.page).getByRole('radio', { name: to }).click()
      // Pressing what is chosen changes nothing. Otherwise cuts get what they don't have yet.
      const usual = all.find((one) => one !== undefined) ?? 'center'
      const chosen = to === 'Vertical' && !all.includes(undefined)
      if (!chosen) {
        this.change((state) => state.clips[clip]!.cuts.forEach((one, i) => {
          const fit = to === 'Vertical' ? all[i] ?? usual : to === 'Fill screen' ? 'center' : 'blur'
          setShape(one, to === 'Original' ? undefined : fit)
        }))
      }
      return to
    },
    'new clip': async () => {
      if (this.work.now.clips.length > 4) return
      await this.menu('New clip')
      const names = this.work.now.clips.map((one) => one.name)
      let number = names.length + 1
      while (names.includes(`Clip ${number}`)) number++
      this.change((state) => { state.clips.push({ name: `Clip ${number}`, cuts: [], finish: [] }) })
      expect((await this.here()).clip).toBe(names.length)
      return `Clip ${number}`
    },
    'switch clip': async () => {
      const to = this.random.whole(0, this.work.now.clips.length - 1)
      await this.page.getByRole('button', { name: /^Clip: / }).click()
      await this.page.getByRole('menuitemradio').nth(to).click()
      expect((await this.here()).clip).toBe(to)
      return `to clip ${to + 1}`
    },
    'remove clip': async () => {
      if (this.work.now.clips.length < 2) return
      const { clip } = await this.here()
      await this.menu('Remove this clip')
      this.change((state) => { state.clips.splice(clip, 1) })
      return `clip ${clip + 1}`
    },
    'rename clip': async () => {
      const { clip } = await this.here()
      const name = `${this.random.one(['Goal', 'Γκολ ⚽', 'a "b" <c>', '../up'])} ${this.done.length}`
      await this.menu('Rename this clip')
      await this.page.getByLabel('Name', { exact: true }).fill(name)
      await press(this.page, 'Enter')
      this.change((state) => { state.clips[clip]!.name = name })
      return name
    },
    'switch project': async () => {
      await this.home()
      const rows = this.page.getByRole('main').getByRole('listitem')
      const listed = await rows.locator('b').allInnerTexts()
      expect(listed.toSorted()).toEqual([...this.works.values()].map((one) => one.now.name).toSorted())
      const missing = FILES.find((file) => ![...this.works.values()].some((one) => one.file === file))
      if (missing) {
        await this.open(missing)
        return `to a new one, ${missing}`
      }
      const to = this.random.whole(0, listed.length - 1)
      await rows.nth(to).getByRole('button').first().click()
      await this.ready()
      this.reopened()
      return `to ${this.work.now.name}`
    },
    export: async () => {
      const zip = await this.export()
      const names = run('unzip', ['-Z1', zip]).toString().trim().split('\n')
      const wanted = this.work.now.clips.filter((one) => one.cuts.length)
      const scripts = names.filter((one) => one.endsWith('.clj'))
      expect(scripts).toHaveLength(wanted.length)
      for (const [i, name] of scripts.entries()) {
        // unzip would read [ ] and * in a name as a pattern.
        const script = run('unzip', ['-p', zip, name.replace(/[[\]*?]/g, '\\$&')]).toString()
        expectScript(script, wanted[i]!.cuts.map((one) => one.times))
        expectSteps(script, wanted[i]!)
      }
      return `${names.length} files`
    },
    import: async () => {
      if (this.works.size > 4) return
      const zip = await this.export()
      const { file, now } = this.work
      const before = this.page.url()
      await this.page.getByTestId('file').setInputFiles(zip)
      await this.page.getByRole('button', { name: 'Import', exact: true }).click()
      await expect(this.page).not.toHaveURL(before)
      await pickNext(this.page, file)
      await this.page.getByRole('button', { name: 'Find the recording' }).click()
      await this.ready()
      expect(this.works.has(this.id)).toBe(false)
      this.works.set(this.id, { file, now: structuredClone(now), past: [], future: [] })
      return 'as a new project'
    },
  }

  /** Away from the list of effects, whose keys are its own. */
  async leaveList() { await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) }

  /** The times that a new text or shake got: from the playhead or the start, and inside. */
  async newTimes(cut: number): Promise<Times> {
    const open = effects(this.page).filter({ has: this.page.locator('.t[aria-expanded=true]') })
    const [start, end] = await Promise.all(['Starts', 'Ends'].map(async (label) =>
      millis(await open.getByLabel(label, { exact: true }).inputValue()))) as Times
    expect(end).toBeGreaterThan(start)
    if (cut >= 0) {
      const { clip } = await this.here()
      const { times } = this.work.now.clips[clip]!.cuts[cut]!
      expect([times[0], millis(await clock(this.page).inputValue())]).toContain(start)
      expect(start).toBeGreaterThanOrEqual(times[0])
      expect(end).toBeLessThanOrEqual(times[1])
    }
    return [start, end]
  }

  /** A second, or as long as the whole clip. */
  async newFade(): Promise<number> {
    const { state } = await this.here()
    const whole = state.cuts.reduce((sum, one) => sum + lengthOf(one), 0) / 1000
    const length = Number((await panel(this.page).getByLabel('Length, typed').inputValue()).replace(' s', ''))
    expect(Math.abs(length - Math.min(1, whole))).toBeLessThan(0.02 * state.cuts.length * 10)
    return length
  }

  async export(): Promise<string> {
    await press(this.page, 'Control+s')
    const download = this.page.waitForEvent('download')
    await press(this.page, 'Enter')
    const path = join(folder, `${this.random.whole(0, 1e9)}-${this.done.length}.zip`)
    await (await download).saveAs(path)
    // Clips without cuts are listed as having no script.
    const dialog = this.page.getByRole('dialog')
    if (this.work.now.clips.some((one) => !one.cuts.length))
      await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)
    return path
  }

  /** Too short for two whole frames, but it may still touch two: a page may do either. */
  unclear(times: Times, edge: number, to: number): boolean {
    const length = edge ? to - times[0] : times[1] - to
    return length > 0 && length < 34
  }

  /** An end before the start is refused, and changes nothing. */
  retimed(clip: number, cut: number, edge: number, to: number) {
    const times: Times = [...this.work.now.clips[clip]!.cuts[cut]!.times]
    times[edge] = to
    if (times[1] <= times[0]) return
    this.change((state) => { state.clips[clip]!.cuts[cut]!.times = times })
  }

  moved(clip: number, from: number, to: number) {
    this.change(({ clips }) => {
      const list = clips[clip]!.cuts
      list.splice(to, 0, ...list.splice(from, 1))
    })
  }

  travel(from: 'past' | 'future', to: 'past' | 'future') {
    const next = this.work[from].pop()
    if (!next) return
    this.work[to].push(this.work.now)
    this.work.now = next
  }
}

const isVertical = (one: Fx) => one.type === 'vertical'
function find(list: Fx[], wanted: Fx): Fx {
  return list.find((one) => JSON.stringify(Object.entries(one).toSorted())
    === JSON.stringify(Object.entries(wanted).toSorted()))!
}
function millis(shown: string): number {
  const [minutes, seconds] = shown.split(':').map(Number)
  return Math.round((minutes! * 60 + seconds!) * 1000)
}

/** Vertical stays where it is if no text is above it. Otherwise it goes before all that it would spoil. */
function setShape(cut: Cut, fit: unknown) {
  const old = cut.effects.findIndex(isVertical)
  const above = cut.effects.findIndex((one) => one.type === 'text')
  if (fit !== undefined && old >= 0 && (above < 0 || old < above)) {
    cut.effects[old]!['fit'] = fit
    return
  }
  cut.effects = cut.effects.filter((one) => !isVertical(one))
  if (fit === undefined) return
  const spoiled = ['black-and-white', 'shake', 'vhs', 'logo', 'text', 'music', 'fade-out']
  const place = cut.effects.findIndex((one) => spoiled.includes(one.type))
  cut.effects.splice(place < 0 ? cut.effects.length : place, 0, { type: 'vertical', fit })
}

/** Every project in this browser, as names and milliseconds. */
async function stored(page: Page): Promise<Record<string, State>> {
  type Range = { start: number; end: number }
  type Stored = { id: string; name: string; media: { id: string; kind: string; name: string }[]; clips: {
    name: string; finish: object[]; parts: (Range & { effects: object[] })[] }[] }
  const all = await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const opening = indexedDB.open('clipscript-studio')
    opening.addEventListener('error', () => reject(opening.error))
    opening.addEventListener('success', () => {
      const reading = opening.result.transaction('projects').objectStore('projects').getAll()
      reading.addEventListener('success', () => {
        opening.result.close()
        resolve(reading.result)
      })
    })
  })) as Stored[]
  const times = ({ start, end }: Range): Times => [Math.round(start * 1000), Math.round(end * 1000)]
  return Object.fromEntries(all.map(({ id, name, media, clips }) => {
    const used = new Set<string>()
    const plain = (list: object[]) => list.map((one): Fx => {
      const { id: _, mediaId, range, ...rest } =
        one as { id: string; type: string; mediaId?: string; range?: Range }
      const file = media.find((other) => other.id === mediaId)?.name
      if (mediaId) used.add(mediaId)
      return { ...rest, ...(mediaId && { file }), ...(range && { range: times(range) }) }
    })
    const state = { name, clips: clips.map((clip) => ({ name: clip.name, finish: plain(clip.finish),
      cuts: clip.parts.map((part) => ({ times: times(part), effects: plain(part.effects) })) })) }
    // Music and pictures that nothing uses any more are not kept in the project.
    expect(media.filter((one) => one.kind !== 'recording' && !used.has(one.id))).toEqual([])
    return [id, state]
  }))
}

/** Marking happens most, as in life. */
const OFTEN = ['mark', 'mark', 'mark', 'mark', 'trim', 'type', 'choose', 'move', 'undo', 'redo',
  'add an effect', 'add an effect', 'add an effect', 'add an effect', 'change an effect', 'change an effect',
  'time a text', 'reorder effects', 'reshape', 'delete after the right panel']

// The longest goes first, so that the others run beside it.
test('a long session: 100 cuts, other clips and projects, two tabs and reloads', async ({ page, context }) => {
  await setUp(page)
  const first = new Journey(page, 100)
  await first.open(FILES[0]!)
  await page.evaluate(() => {
    const slow: { keys: number[]; tasks: number[] } = { keys: [], tasks: [] }
    Object.assign(window, { slow })
    new PerformanceObserver((list) => {
      for (const one of list.getEntries()) if (one.name === 'keydown') slow.keys.push(one.duration)
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
    new PerformanceObserver((list) => {
      for (const one of list.getEntries()) slow.tasks.push(one.duration)
    }).observe({ type: 'longtask' })
  })
  /** Counted in frames. */
  const list: Times[] = []
  for (let i = 0; i < 100; i++) {
    const length = 2 + i % 5
    await press(page, 'i', ...Array.from({ length }, () => 'ArrowRight'), 'o')
    const start = list.at(-1)?.[1] ?? 0
    list.push([start, start + length])
  }
  first.change(({ clips }) => { clips[0]!.cuts = list.map(([from, to]) =>
    ({ times: [at(from), at(to)], effects: [] })) })
  await first.check()
  await press(page, 'i', 'ArrowRight', 'ArrowRight', 'o')
  await expect(page.getByRole('status')).toContainText('100 cuts')
  await press(page, 'Escape', 'Escape')
  for (let i = 0; i < 20; i++) await first.actions[first.random.one(['move', 'choose', 'trim', 'type'])]!()
  await first.check()
  const { keys, tasks } = await page.evaluate(() =>
    (window as unknown as { slow: { keys: number[]; tasks: number[] } }).slow)
  console.log(`up to 100 cuts: slowest key press on screen after ${Math.max(0, ...keys)} ms, `
    + `tasks over 50 ms: ${tasks.map(Math.round).join(', ') || 'none'}`)
  expect(Math.max(0, ...keys)).toBeLessThan(100)

  await first.actions['reload']!()
  await first.check()
  await first.actions['new clip']!()
  await first.actions['mark']!()
  await first.check()

  // Another tab has another project open, at the same time.
  const second = new Journey(await context.newPage(), 101)
  await setUp(second.page)
  await second.open(FILES[1]!)
  first.works.set(second.id, second.work)
  second.works.set(first.id, first.work)
  for (let i = 0; i < 6; i++) {
    await Promise.all([first, second].map(async (one) => {
      await one.page.bringToFront()
      await one.actions['mark']!()
    }))
    if (i === 3) await second.actions['reload']!()
    // Both have stored their own, and neither the other's.
    await expectSaved(first.page)
    await expectSaved(second.page)
    await first.check()
    await second.check()
  }
})

for (const seed of SEEDS) {
  test(`an ordinary journey in any order, seed ${seed}`, async ({ page }) => {
    await setUp(page)
    const journey = new Journey(page, seed)
    await journey.open(FILES[0]!)
    const names = [...OFTEN, ...Object.keys(journey.actions)]
    try {
      for (let i = 0; i < STEPS; i++) {
        let did: string | void = undefined
        // Not everything is possible at every moment.
        while (did === undefined) {
          const name = journey.random.one(names)
          journey.done[i] = `${name} (not finished)`
          did = await journey.actions[name]!()
          journey.done[i] = `${name}: ${did}`
        }
        await journey.check()
      }
    } catch (error) {
      console.log(`seed ${seed}, step ${journey.done.length} of ${STEPS}. To repeat it: `
        + `JOURNEY_SEED=${seed} JOURNEY_STEPS=${STEPS} npm run test:browser -- journey-random\n`
        + journey.done.map((one, i) => `${i + 1}. ${one}`).join('\n'))
      throw error
    }
  })
}
