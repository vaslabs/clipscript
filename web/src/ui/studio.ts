/** What is open and what a person can do with it. Screens only show this and call it. */
import { batch, computed, effect, signal } from '@preact/signals'
import {
  addClip, addMedia, addPart, EditError, forgetUnused, movePart, removeClip, removePart, renameClip,
  renameProject, retimePart, updateMedia,
} from '../model/edit.ts'
import { History } from '../model/history.ts'
import {
  type Clip, type Id, type Media, newClip, newId, newPart, newProject, type Project, ProjectError,
} from '../model/project.ts'
import { joinedTime, partLength } from '../model/time.ts'
import {
  createProject, deleteProject, forgetFile, type Hold, holdProject, keepStorage, listProjects, loadFile, loadProject,
  type ProjectSummary, rawProject, saveFile, saveProject, type StoredFile,
} from '../store/db.ts'
import { saveProblem, Saver, type SaveState } from '../store/saver.ts'
import { canRead, choose, type Chosen, download, isZip, reopen } from './files.ts'
import * as finished from './finished.ts'
import type { Handed } from './handover.ts'
import { findMissing, missing, unstored, unstoredIn } from './kept.ts'
import type { Moment } from './moments.ts'
import { textNews } from './news.ts'
import * as player from './player.ts'
import { refusal } from './reasons.ts'
import { count, seconds, shortTime } from './words.ts'

export type Screen =
  | { kind: 'starting' }
  | { kind: 'home' }
  | { kind: 'opening'; name: string; size: number }
  /** `keep`: the file that was open before still works. */
  | { kind: 'cant-play'; name: string; reason: player.Reason; keep?: boolean }
  | { kind: 'permission'; media: Media; handle: FileSystemFileHandle }
  | { kind: 'missing'; media: Media }
  /** The chosen file can be read, but it ends before a cut does, for example. */
  | { kind: 'unfit'; media: Media; reason: string; keep: boolean }
  /** `copy`: this browser has the old one inside the project, and accepting another removes it. */
  | { kind: 'different'; media: Media; chosen: Chosen; facts: player.Facts; keep: boolean; copy: boolean }
  /** The file can't be read any more, or the player gave up on it. */
  | { kind: 'lost'; media: Media; why: 'file' | 'player' }
  | { kind: 'damaged'; id: Id; reason: string }
  | { kind: 'editor' }
export type Dialog =
  | { kind: 'keys' } | { kind: 'about' } | { kind: 'export' } | { kind: 'save' }
  | { kind: 'import'; file: File }
  | { kind: 'delete'; project: ProjectSummary }
  | { kind: 'rename'; what: 'project' | 'clip' }
/** `see` offers the other view. `undo` is the version that the message is about: only that is undone. */
export type Note = { text: string; bad?: boolean; undo?: Project; see?: 'clip' | 'recording'; handed?: Handed }

export const screen = signal<Screen>({ kind: 'starting' })
export const dialog = signal<Dialog | null>(null)
export const note = signal<Note | null>(null)
export const project = signal<Project | null>(null)
export const projects = signal<ProjectSummary[]>([])
/** Why this browser can't store anything at all, such as in some private windows. */
export const storageProblem = signal<string | null>(null)
export const readOnly = signal(false)
export const saved = signal<SaveState>({ kind: 'saved' })
export const clipId = signal<Id>('')
/** A cut, or the whole clip. */
export const selected = signal<Id | null>(null)
/** True while a video is being written. Nothing may be opened or closed then. */
export const saving = signal(false)
export const WHOLE = 'finish'
/** Where a cut starts, between I and O. */
export const mark = signal<number | null>(null)
/** Goes up whenever a person picks a cut, also the one that is chosen already. */
export const picks = signal(0)
/** The cut that was just marked, until its note has the keyboard. */
export const newest = signal<Id | null>(null)
export const steps = signal({ undo: false, redo: false })

export const clip = computed<Clip | null>(() =>
  project.value?.clips.find((one) => one.id === clipId.value) ?? project.value?.clips[0] ?? null)
export const recording = computed<Media | null>(() =>
  project.value?.media.find((one) => one.kind === 'recording') ?? null)
export const selectedIndex = computed(() =>
  clip.value?.parts.findIndex((one) => one.id === selected.value) ?? -1)
/** Without cuts there is no whole clip to change. */
export const wholeChosen = computed(() =>
  selected.value === WHOLE && (clip.value?.parts.length ?? 0) > 0)
/** False if what was chosen is gone. */
const somethingChosen = () => selectedIndex.value >= 0 || wholeChosen.value
export const cutCount = computed(() =>
  project.value?.clips.reduce((sum, one) => sum + one.parts.length, 0) ?? 0)

let noteTimer: ReturnType<typeof setTimeout> | undefined
/** `undo` offers to undo the last change, if that changed anything. */
export function say(text: string, { undo: offers, ...more }: Omit<Note, 'text' | 'undo'> & { undo?: boolean } = {}): void {
  clearTimeout(noteTimer)
  note.value?.handed?.letGo()
  note.value = { text, ...more, ...(offers && changed && changed === project.value && { undo: changed }) }
  noteTimer = setTimeout(quiet, 10_000)
}
export function quiet(): void {
  note.value?.handed?.letGo()
  note.value = null
}
/** Stays longer than other messages, because it takes a while to notice that nothing came. */
export function sayHanded(handed: Handed): void {
  say(`${handed.name} is in your browser's downloads.`, { handed })
  clearTimeout(noteTimer)
  noteTimer = setTimeout(quiet, 60_000)
}
/** A warning is over once something works. */
export function warningDone(): void { if (note.value?.bad) quiet() }

/** A sentence for people. Anything unexpected goes to the console too. */
export function explain(error: unknown): string {
  if (error instanceof EditError || error instanceof ProjectError) return error.message
  console.warn(error)
  return `That didn't work: ${saveProblem(error)}.`
}

// Changes

let history = new History(newProject(''))
/** What the last change made, or null if it changed nothing. */
let changed: Project | null = null
/** What was chosen in each version of the project, so that undo brings that back too. */
const choices = new WeakMap<Project, { clip: Id; part: Id | null }>()
export const saver = new Saver(saveProject, (state) => { saved.value = state })
/** True while a cut's edge follows the mouse. */
let dragging: object | null = null

function remember(): void {
  choices.set(history.present, { clip: clipId.value, part: selected.value })
}

function show(next: Project): void {
  project.value = next
  steps.value = { undo: history.canUndo, redo: history.canRedo }
}

const LOOK_ONLY = "This project is open in another tab, so it can't be changed here."
export function lookOnly(): boolean {
  if (readOnly.value) say(LOOK_ONLY, { bad: true })
  return readOnly.value
}

type Change = (from: Project) => Project

/** Applies a change, or gives the reason why it can't be made. */
export function change(make: Change, field?: string): string | null {
  changed = null
  if (readOnly.value) return LOOK_ONLY
  if (!project.value || dragging) return 'Nothing can be changed right now.'
  try {
    const next = forgetUnused(history.present, make(history.present))
    warningDone()
    if (next === history.present) return null
    remember()
    history.push(next, field)
    show(next)
    saver.change(next)
    changed = next
    return null
  } catch (error) { return explain(error) }
}

/** Applies a change, or says why it can't be made. */
export function edit(make: Change, field?: string): boolean {
  const problem = change(make, field)
  if (problem) say(problem, { bad: true })
  return !problem
}

/** The effects of every clip and cut, by its id. */
const effectLists = ({ clips }: Project) => new Map(clips.flatMap(({ id, finish, parts }) =>
  [[id, finish] as const, ...parts.map((one) => [one.id, one.effects] as const)]))

/** True if undoing or redoing changed the effects of a cut or clip that is still there. */
function changedEffects(before: Project, after: Project): boolean {
  const old = effectLists(before)
  return [...effectLists(after)].some(([id, effects]) => {
    const was = old.get(id)
    return was && (was.length !== effects.length || effects.some((one, i) => one !== was[i]))
  })
}

function travel(back: boolean): void {
  if (!project.value || dragging || lookOnly()) return
  if (back ? !history.canUndo : !history.canRedo) return say(`Nothing to ${back ? 'undo' : 'redo'}.`)
  batch(() => {
    if (!choices.has(history.present)) remember()
    const before = history.present
    const next = back ? history.undo() : history.redo()
    if (changedEffects(before, next)) leaveCut()
    const choice = choices.get(next)
    if (choice) {
      clipId.value = choice.clip
      selected.value = choice.part
    }
    show(next)
    // Something that exists is always chosen, if there is anything.
    clipId.value = clip.value!.id
    if (!somethingChosen()) selected.value = clip.value!.parts.at(-1)?.id ?? null
    saver.change(next)
    say(back ? 'Undone.' : 'Redone.')
  })
}
export const undo = () => travel(true)
export const redo = () => travel(false)

/**
 * Follows the mouse. Each step starts from the project before the drag, so moving back brings
 * everything back too, and the whole drag is one step to undo.
 */
export function dragChange(done: (before: Project) => void) {
  const before = history.present
  let next = before
  const me = {}
  dragging = me
  return {
    move(make: Change) {
      if (dragging !== me) return
      try {
        next = make(before)
        project.value = next
      } catch { /* Something is in the way: stay at the last place that worked. */ }
    },
    cancel() {
      if (dragging !== me) return
      dragging = null
      project.value = history.present
    },
    end() {
      // The project was closed meanwhile, such as with the Back button.
      if (dragging !== me) return
      dragging = null
      if (next === before) return
      if (!edit(() => next)) project.value = history.present
      else done(before)
    },
  }
}

export function dragEdge(partId: Id, edge: 'start' | 'end') {
  const { id } = clip.value!
  const drag = dragChange((before) => {
    const part = clip.value!.parts.find((one) => one.id === partId)!
    sayRetimed(before, partId, `now ${edge}s at ${shortTime(part[edge])}`)
  })
  return {
    move: (to: number) => drag.move((from) => retimePart(from, id, partId, { [edge]: to })),
    end: drag.end,
  }
}

// Cuts

/**
 * Whether the last thing that people did was to choose or mark a cut. After work in the right
 * panel, Delete without anything in focus must not remove the cut.
 */
let aboutCut = true
export const leaveCut = () => { aboutCut = false }
export const isAboutCut = () => aboutCut

/** Says what was changed, and what that did to texts with times. */
export function sayChanged(what: string, before: Project, partId?: Id): void {
  say(what + textNews(before, history.present, clip.value!.id, partId), { undo: true })
}

/** The project's files: how long a cut is depends on its recording's frames. */
const allFiles = () => project.value!.media

/** Says so if the picture is not at the moment that the clock shows. */
export function behind(): boolean {
  if (player.behind()) say('The picture is still loading. Wait for it, then try again.', { bad: true })
  return player.behind()
}

/** The finished clip has no moments outside its cuts, so marking stays with the recording. */
function onlyInRecording(): boolean {
  if (finished.view.value === 'recording') return false
  say('Switch to the recording to mark cuts.', { bad: true, see: 'recording' })
  return true
}

export function startCut(): void {
  if (lookOnly() || onlyInRecording() || behind()) return
  quiet()
  mark.value = player.time.value
}

export function forgetMark(): void { mark.value = null }

export function endCut(): void {
  if (lookOnly() || onlyInRecording() || behind()) return
  const start = mark.value
  const end = player.endHere()
  if (start === null) return say('Press I where the cut starts, then O where it ends.', { bad: true })
  // The start is kept, so that only the end has to be found again.
  if (end <= start)
    return say('The end has to come after the start. Nothing was added.', { bad: true })
  const part = newPart(recording.value!.id, start, end)
  batch(() => {
    if (!edit((from) => addPart(from, clip.value!.id, part))) return
    mark.value = null
    selected.value = part.id
    newest.value = part.id
    aboutCut = true
    say(`Cut ${clip.value!.parts.length} added, ${seconds(partLength(part, allFiles()))}.`, { undo: true })
  })
}

export function pick(partId: Id): void {
  const part = clip.value?.parts.find((one) => one.id === partId)
  if (!part) return
  quiet()
  aboutCut = true
  batch(() => {
    selected.value = part.id
    picks.value++
  })
  player.pause()
  if (finished.view.value === 'recording') return player.seekToCut(part.start)
  finished.pause()
  finished.goToMoment({ index: selectedIndex.value, at: part.start })
}

export function pickWhole(): void {
  quiet()
  selected.value = WHOLE
}

/** The whole clip comes after the last cut. */
export function pickNext(by: number): void {
  const parts = clip.value?.parts ?? []
  if (!parts.length) return say('No cuts yet. Press I where the first one starts.')
  const from = wholeChosen.value ? parts.length : selectedIndex.value
  const to = parts[Math.max(from + by, 0)]
  if (to) pick(to.id)
  else pickWhole()
}

export function moveCut(partId: Id | null, to: number): void {
  if (!partId || partId === WHOLE || to < 0 || to >= (clip.value?.parts.length ?? 0)) return
  const before = history.present
  batch(() => {
    if (!edit((from) => movePart(from, clip.value!.id, partId, to))) return
    selected.value = partId
    aboutCut = true
    sayChanged(`Now cut ${to + 1} of ${clip.value!.parts.length}.`, before)
  })
}

export function removeCut(): void {
  const at = selectedIndex.value
  const id = selected.value
  if (at < 0 || !id) return say('Choose a cut first.', { bad: true })
  const before = history.present
  batch(() => {
    if (!edit((from) => removePart(from, clip.value!.id, id))) return
    const { parts } = clip.value!
    selected.value = (parts[at] ?? parts.at(-1))?.id ?? null
    aboutCut = true
    sayChanged(`Cut ${at + 1} removed.`, before)
  })
}

const TEXT_MOVED = 'Text was moved to stay inside the cut.'

/** True if a text had no room left where it was. Losing only its end or start is expected. */
function textMoved(before: Project, after: Project, partId: Id): boolean {
  const effects = (from: Project) =>
    from.clips.flatMap((one) => one.parts).find((one) => one.id === partId)?.effects ?? []
  const old = new Map(effects(before).map((one) => [one.id, one]))
  return effects(after).some((one) => {
    const was = old.get(one.id)
    return one.type === 'text' && was?.type === 'text' && one.range && was.range
      && (one.range.start < was.range.start || one.range.end > was.range.end)
  })
}

function sayRetimed(before: Project, partId: Id, what: string): void {
  const moved = textMoved(before, history.present, partId) ? ` ${TEXT_MOVED}` : ''
  const at = clip.value!.parts.findIndex((one) => one.id === partId)
  sayChanged(`Cut ${at + 1} ${what}.${moved}`, before)
}

/** Moves an edge of a cut, the chosen one unless told. `where` says to where, for the message. */
export function retime(edge: 'start' | 'end', to: number, where: string, id = selected.value): void {
  const find = () => clip.value?.parts.find((one) => one.id === id)
  const was = find()
  if (!id || !was) return say('Choose a cut first.', { bad: true })
  const before = history.present
  if (!edit((from) => retimePart(from, clip.value!.id, id, { [edge]: to }))) return
  const now = find()!
  sayRetimed(before, id, `now ${edge}s ${where}${now === was ? ''
    : `: ${seconds(partLength(was, allFiles()))} became ${seconds(partLength(now, allFiles()))}`}`)
}

export function retimeHere(edge: 'start' | 'end'): void {
  let at = player.time.value
  if (finished.view.value === 'recording') {
    if (behind()) return
  } else if (selectedIndex.value >= 0) {
    const moment = finished.moment()
    if (moment?.index !== selectedIndex.value)
      return say(`Go to a moment in cut ${selectedIndex.value + 1} first.`, { bad: true })
    at = player.frameStart(moment.at)
  }
  retime(edge, edge === 'end' ? player.endHere(at) : at, 'here')
}

/**
 * The cut that a moment of the recording is in, or -1. The chosen cut comes first, and its exact
 * end counts, because that is where O leaves the playhead.
 */
export function cutAt(at: number): number {
  const parts = clip.value?.parts ?? []
  const chosen = parts[selectedIndex.value]
  return chosen && at >= chosen.start - 1e-6 && at <= chosen.end + 1e-6 ? selectedIndex.value
    : parts.findIndex((one) => at >= one.start - 1e-6 && at < one.end - 1e-6)
}

/** The moment on screen, and which cut it is in, or -1. */
export function here(): Moment {
  const shown = finished.view.value === 'clip' ? finished.moment() : null
  return shown ?? { index: cutAt(player.time.value), at: player.time.value }
}

/** Where a moment of a cut is in the finished clip. */
export function finishedTime(index: number, at: number): number {
  return joinedTime(clip.value!, allFiles(), index, at)
}

export function inClip(at: number): number | null {
  const index = cutAt(at)
  return index < 0 ? null : finishedTime(index, at)
}

// Clips

export function chooseClip(id: Id): void {
  batch(() => {
    clipId.value = id
    mark.value = null
    aboutCut = true
    selected.value = clip.value?.parts[0]?.id ?? null
    quiet()
  })
}

export function addNewClip(): void {
  const names = new Set(project.value?.clips.map((one) => one.name))
  let number = names.size + 1
  while (names.has(`Clip ${number}`)) number++
  const added = newClip(`Clip ${number}`)
  if (edit((from) => addClip(from, added))) chooseClip(added.id)
}

export function removeThisClip(): void {
  const gone = clip.value
  if (!gone) return
  batch(() => {
    if (!edit((from) => removeClip(from, gone.id))) return
    chooseClip(project.value!.clips[0]!.id)
    say(`${gone.name} removed.`, { undo: true })
  })
}

export function rename(what: 'project' | 'clip', name: string): boolean {
  return edit((from) =>
    what === 'project' ? renameProject(from, name) : renameClip(from, clip.value!.id, name))
}

// Opening. Each attempt has a number, so that one that was given up can't come back later.

let attempt = 0
let hold: Hold | null = null
/** The file on screen, for the zip. */
let currentFile: File | null = null

/** The version that was last exported, which is safe even if it couldn't be stored. */
let exported: Project | null = null
export function wasExported(version: Project): void { exported = version }
export const isExported = () => project.value !== null && project.value === exported

/** What leaving would lose, because it isn't kept anywhere, or null. */
export async function wouldLose(): Promise<string | null> {
  await saver.flush()
  if (isExported()) return null
  const [file] = unstoredIn(project.value)
  const what = saver.unsaved ? 'Your last changes are' : file && `${file.name} is`
  return what ? `${what} not saved. Export the zip before you leave this project.` : null
}

async function leave(): Promise<boolean> {
  if (saving.value) return false
  const loss = await wouldLose()
  if (loss) {
    say(loss, { bad: true })
    return false
  }
  saver.forget()
  saved.value = { kind: 'saved' }
  dragging = null
  hold?.release()
  hold = null
  currentFile = null
  player.unload()
  batch(() => {
    project.value = null
    readOnly.value = false
    mark.value = null
    selected.value = null
    clipId.value = ''
    dialog.value = null
    steps.value = { undo: false, redo: false }
    quiet()
  })
  return true
}

const address = () => location.hash.replace(/^#/, '')
const setAddress = (id: Id) => {
  if (address() !== id) window.history.pushState(null, '', id ? `#${id}` : location.pathname)
}

async function refreshProjects(): Promise<void> {
  try {
    projects.value = await listProjects()
    storageProblem.value = null
  } catch (error) {
    storageProblem.value = saveProblem(error)
  }
}

export async function goHome(): Promise<void> {
  const mine = ++attempt
  if (!await leave() || mine !== attempt) return
  setAddress('')
  await refreshProjects()
  if (mine === attempt) screen.value = { kind: 'home' }
}

/** Opens what the address says: a reload comes back to the same project. */
export async function followAddress(): Promise<void> {
  const id = address()
  if (id && id === project.value?.id) return
  await (id ? openProject(id) : goHome())
  // If leaving was refused, the address has to say what is still open.
  if (project.value) setAddress(project.value.id)
}

const waitsForFile = () =>
  ['missing', 'permission', 'different', 'cant-play', 'lost', 'unfit'].includes(screen.value.kind)

export async function openChosen(chosen: Chosen | null): Promise<void> {
  if (!chosen) return
  if (isZip(chosen.file)) dialog.value = { kind: 'import', file: chosen.file }
  else if (project.value && waitsForFile()) await useRecording(chosen)
  else await openRecording(chosen)
}

export async function chooseFile(kind: 'video' | 'zip'): Promise<void> {
  try {
    await openChosen(await choose(kind))
  } catch (error) {
    say(explain(error), { bad: true })
  }
}

/** Another file under the same cuts, also if it looks the same: the one that is open is damaged. */
export async function chooseAnother(): Promise<void> {
  try {
    const chosen = await choose('video')
    if (chosen && project.value) await compare(chosen)
  } catch (error) { say(explain(error), { bad: true }) }
}

async function openRecording(chosen: Chosen): Promise<void> {
  const { file } = chosen
  await refreshProjects()
  // The same recording again means going on with the work, not starting over. The time of
  // its last change may differ, because copying a file changes it. It only picks between projects.
  const alike = projects.value.filter(({ damaged, recording: one }) =>
    !damaged && one?.name === file.name && one.size === file.size)
  let fitting = alike
  if (alike.length > 1) {
    const now = attempt
    const facts = await player.inspect(file).catch(() => null)
    if (now !== attempt) return
    if (facts) fitting = alike.filter((one) => !looksDifferent(one.recording!, facts))
  }
  const known = fitting.find((one) => one.recording!.lastModified === file.lastModified)
    ?? fitting[0] ?? alike[0]
  if (!known) return startNew(chosen)
  if (known.id !== project.value?.id) await openProject(known.id, chosen)
  else if (screen.value.kind === 'editor' && known.recording!.lastModified === file.lastModified)
    return say('This recording is already open.')
  else await useRecording(chosen)
  sayContinuing(known.id)
}

function sayContinuing(id: Id): void {
  const now = project.value
  if (screen.value.kind !== 'editor' || now?.id !== id || note.value?.bad) return
  say(`Continuing ${now.name}, ${count(cutCount.value, 'cut')}.`)
}

/** After the question whether it is the same recording: yes. */
export async function useAnyway(chosen: Chosen): Promise<void> {
  const id = project.value?.id
  await useRecording(chosen, true)
  if (id) sayContinuing(id)
}

const whyNot = (error: unknown, { name }: File) =>
  error instanceof player.CantPlay ? refusal(name, error.reason) : explain(error)

export async function startNew(chosen: Chosen): Promise<void> {
  const { file, handle } = chosen
  const mine = ++attempt
  // What is open stays until it is certain that this file can take its place.
  if (project.value) {
    say(`Opening ${file.name}…`)
    try {
      await player.check(file)
    } catch (error) {
      if (mine === attempt) say(whyNot(error, file), { bad: true })
      return
    }
    if (mine !== attempt) return
    quiet()
  }
  if (!await leave() || mine !== attempt) return
  screen.value = { kind: 'opening', name: file.name, size: file.size }
  try {
    const facts = await player.load(file)
    if (mine !== attempt) return
    const media: Media = {
      id: newId(), kind: 'recording', name: file.name, size: file.size,
      lastModified: file.lastModified, ...facts,
    }
    const fresh = addMedia(newProject(file.name.replace(/\.[^.]+$/, '') || file.name), media)
    let stored = true
    await createProject(fresh, handle ? [{ mediaId: media.id, projectId: fresh.id, handle }] : [])
      .catch(() => { stored = false })
    keepStorage()
    const taken = await holdProject(fresh.id, () => void takeOver(fresh.id))
    if (mine !== attempt) return taken.release()
    hold = taken
    currentFile = file
    adopt(fresh)
    if (stored) saved.value = { kind: 'saved' }
    // This fails again and says why, and goes on trying.
    else saver.change(fresh)
    setAddress(fresh.id)
    screen.value = { kind: 'editor' }
  } catch (error) {
    await openingFailed(error, mine, file)
  }
}

async function openingFailed(error: unknown, mine: number, file?: File): Promise<void> {
  if (mine !== attempt) return
  if (error instanceof player.CantPlay && file) {
    player.unload()
    screen.value = { kind: 'cant-play', name: file.name, reason: error.reason }
    return
  }
  await goHome()
  say(explain(error), { bad: true })
}

const CHOSEN = 'clipscript-chosen-'
// Kept apart from the project: looking at another cut is not a change to it.
effect(() => {
  const id = project.value?.id
  const choice = { clip: clipId.value, part: selected.value }
  if (!id || !choice.clip) return
  try { localStorage.setItem(CHOSEN + id, JSON.stringify(choice)) } catch { /* Not important. */ }
})
function lastChoice(id: Id): { clip?: Id; part?: Id | null } | null {
  try { return JSON.parse(localStorage.getItem(CHOSEN + id) ?? 'null') } catch { return null }
}

function adopt(opened: Project): void {
  aboutCut = true
  missing.value = new Set()
  findMissing(opened).then((found) => { if (project.value?.id === opened.id) missing.value = found })
    .catch((error: unknown) => console.warn(error))
  batch(() => {
    if (!clipId.value) {
      const last = lastChoice(opened.id)
      clipId.value = last?.clip ?? ''
      selected.value = last?.part ?? null
    }
    history = new History(opened)
    show(opened)
    if (!opened.clips.some((one) => one.id === clipId.value)) clipId.value = opened.clips[0]!.id
    if (!somethingChosen()) selected.value = clip.value?.parts[0]?.id ?? null
  })
}

/** The other tab was closed. Carry on from what it stored. */
async function takeOver(id: Id): Promise<void> {
  try {
    const stored = await loadProject(id)
    if (!stored || project.value?.id !== id) return
    batch(() => {
      adopt(stored)
      readOnly.value = false
      say('The other tab was closed. You can edit here now.')
    })
  } catch (error) { say(explain(error), { bad: true }) }
}

export async function openProject(id: Id, chosen?: Chosen): Promise<void> {
  const mine = ++attempt
  if (!await leave() || mine !== attempt) return
  try {
    const taken = await holdProject(id, () => void takeOver(id))
    if (mine !== attempt) return taken.release()
    hold = taken
    const stored = await loadProject(id)
    if (mine !== attempt) return
    if (!stored) {
      await goHome()
      return say('That project is not in this browser.', { bad: true })
    }
    batch(() => {
      readOnly.value = !taken.mine
      saved.value = { kind: 'saved' }
      adopt(stored)
    })
    setAddress(id)
    await findRecording(chosen)
  } catch (error) {
    if (mine === attempt && error instanceof ProjectError) {
      setAddress(id)
      screen.value = { kind: 'damaged', id, reason: error.message }
    } else await openingFailed(error, mine)
  }
}

async function findRecording(chosen?: Chosen): Promise<void> {
  const media = recording.value
  if (!media) throw new ProjectError('This project has no recording in it.')
  if (chosen) return useRecording(chosen)
  const mine = attempt
  const kept = await loadFile(media.id)
  if (mine !== attempt) return
  if (kept?.file) {
    return useRecording({ file: new File([kept.file], media.name,
      { lastModified: media.lastModified }) })
  }
  if (!kept?.handle) { screen.value = { kind: 'missing', media }; return }
  const access = await reopen(kept.handle)
  if (mine !== attempt) return
  if (access === 'ask') screen.value = { kind: 'permission', media, handle: kept.handle }
  else if (access === 'gone') screen.value = { kind: 'missing', media }
  else await useRecording({ file: access.file, handle: kept.handle })
}

/** The click that lets Chrome read the file again. */
export async function allowAgain(): Promise<void> {
  const now = screen.value
  if (now.kind !== 'permission') return
  const access = await reopen(now.handle, true)
  if (screen.value !== now) return
  if (access === 'gone') screen.value = { kind: 'missing', media: now.media }
  else if (access === 'ask')
    say('The browser may not open the file yet. Try again, or choose the file.', { bad: true })
  else await useRecording({ file: access.file, handle: now.handle })
}

const differ = (one: number | undefined, other: number, by = 0) =>
  one !== undefined && Math.abs(one - other) > by

/** Compares what is known: projects from elsewhere may not say everything. */
function looksDifferent(media: Media, { duration, width, height, fps }: player.Facts): boolean {
  return differ(media.duration, duration, 0.05) || differ(media.width, width)
    || differ(media.height, height)
    || (media.fps !== undefined && differ(media.fps[0] / media.fps[1], fps[0] / fps[1], 0.01))
}

/** Whether the file that was open can be gone back to, after trying `file`. */
const canKeep = async (file: File) =>
  currentFile !== null && currentFile !== file && await canRead(currentFile)

async function askIfSame(media: Media, chosen: Chosen, facts: player.Facts, mine: number): Promise<void> {
  const keep = await canKeep(chosen.file)
  const copy = !readOnly.value && !!(await loadFile(media.id).catch(() => null))?.file
  if (mine === attempt) screen.value = { kind: 'different', media, chosen, facts, keep, copy }
}

/** Goes back to the file that was open before another one was tried. */
export async function keepOld(): Promise<void> {
  attempt++
  quiet()
  if (player.reader.value && !player.lost.value) screen.value = { kind: 'editor' }
  else await openAgain()
}

/** Asks whether it is the same recording. */
async function compare(chosen: Chosen): Promise<void> {
  const media = recording.value!
  const { file } = chosen
  const mine = ++attempt
  try {
    const facts = await player.inspect(file)
    if (mine === attempt) await askIfSame(media, chosen, facts, mine)
  } catch (error) {
    const keep = await canKeep(file)
    if (mine !== attempt) return
    // There is a way to make a copy that plays, and that screen has it.
    if (error instanceof player.CantPlay && error.reason === 'picture-format')
      screen.value = { kind: 'cant-play', name: file.name, reason: error.reason, keep }
    else say(whyNot(error, file), { bad: true })
  }
}

/**
 * Notes where the recording is. A copy that this browser keeps is only given up after a clear yes:
 * a file with the same name and size may still be another one, or damaged.
 */
async function keepPlace(place: StoredFile, sure: boolean): Promise<void> {
  if (!sure && (await loadFile(place.mediaId))?.file) return
  if (place.handle) await saveFile(place)
  else if (sure) await forgetFile(place.mediaId)
}

/** Puts a file under the project's cuts. A file that looks different needs a clear yes. */
export async function useRecording(chosen: Chosen, sure = false): Promise<void> {
  const media = recording.value
  if (!media) return
  const { file, handle } = chosen
  if (!sure && (file.name !== media.name || file.size !== media.size)) return compare(chosen)
  const mine = ++attempt
  screen.value = { kind: 'opening', name: file.name, size: file.size }
  try {
    const facts = await player.load(file)
    if (mine !== attempt) return
    if (!sure && looksDifferent(media, facts)) {
      player.unload()
      return await askIfSame(media, chosen, facts, mine)
    }
    const changes = { name: file.name, size: file.size, lastModified: file.lastModified, ...facts }
    const same = Object.entries(changes).every(([key, value]) =>
      JSON.stringify(media[key as keyof Media]) === JSON.stringify(value))
    // Not a step to undo: it is about the file, not about the edit.
    const next = same ? project.value! : updateMedia(project.value!, media.id, changes)
    const before = currentFile
    currentFile = file
    if (!readOnly.value) {
      if (!same) {
        adopt(next)
        saver.change(next)
      }
      keepPlace({ mediaId: media.id, projectId: next.id, ...(handle && { handle }) }, sure && file !== before)
        .catch((error: unknown) => console.warn(error))
    }
    screen.value = { kind: 'editor' }
    const first = clip.value?.parts[selectedIndex.value]
    if (first) player.seekToCut(first.start)
  } catch (error) {
    const keep = await canKeep(file)
    if (mine !== attempt) return
    player.unload()
    if (error instanceof player.CantPlay) {
      screen.value = { kind: 'cant-play', name: file.name, reason: error.reason, keep }
      return
    }
    if (error instanceof EditError) {
      quiet()
      screen.value = { kind: 'unfit', media, reason: error.message, keep }
      return
    }
    screen.value = { kind: 'missing', media }
    say(explain(error), { bad: true })
  }
}

// Without its file, the picture stands still while the clock goes on, so marking has to stop.
effect(() => {
  const why = player.lost.value
  const media = recording.peek()
  // While a video is being saved, that dialog says what happened. This comes once it is closed.
  if (!why || !media || dialog.value?.kind === 'save' || screen.peek().kind !== 'editor') return
  batch(() => {
    dialog.value = null
    quiet()
    screen.value = { kind: 'lost', media, why }
  })
})

/** Opens the file again after the player gave up on it. */
export async function openAgain(): Promise<void> {
  if (currentFile) await useRecording({ file: currentFile }, true)
}

/** The recording, if it is part of a failed export and can't be read any more. */
export async function unreadable(): Promise<string | null> {
  return currentFile && !await canRead(currentFile) ? currentFile.name : null
}

/** Throws an EditError if another tab has the project open. */
export async function deleteForGood(id: Id): Promise<void> {
  const taken = await holdProject(id, () => {})
  try {
    if (!taken.mine)
      throw new EditError('This project is open in another tab. Close it there first.')
    await deleteProject(id)
    try { localStorage.removeItem(CHOSEN + id) } catch { /* Not important. */ }
  } finally { taken.release() }
  await refreshProjects()
}

/** A damaged project is only deleted if its owner asks. They can take it as it is. */
export async function downloadDamaged(id: Id): Promise<void> {
  const text = JSON.stringify(await rawProject(id), null, 2)
  download(new Blob([text], { type: 'application/json' }), 'project.json')
}

/** Stores an imported project and opens it. */
export async function openImported(imported: Project, files: Map<Id, File>): Promise<void> {
  // Said before anything is stored, because the dialog covers the message line.
  const loss = await wouldLose()
  if (loss) throw new EditError(loss)
  await createProject(imported,
    [...files].map(([mediaId, file]) => ({ mediaId, projectId: imported.id, file })))
  keepStorage()
  await openProject(imported.id)
}

/** A project's file, for the zip. */
export async function fileFor(media: Media): Promise<Blob | undefined> {
  if (media.id === recording.value?.id && currentFile) return currentFile
  const held = unstored.value.get(media.id)
  if (held) return held
  const kept = await loadFile(media.id)
  if (kept?.file) return kept.file
  const access = kept?.handle && await reopen(kept.handle)
  return typeof access === 'object' ? access.file : undefined
}
