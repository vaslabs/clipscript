import { signal } from '@preact/signals'
import { pause, seek, step, time, togglePlay } from './player.ts'
import {
  dialog, endCut, forgetMark, mark, moveCut, note, pickNext, project, redo, removeCut, retimeHere, screen,
  selected, selectedIndex, startCut, undo,
} from './studio.ts'

type Shortcut = { keys: string[]; does: string; actions: Record<string, () => void> }

const OFF = 'clipscript-letters-off'
function stored(): boolean {
  try { return localStorage.getItem(OFF) === 'yes' } catch { return false }
}
/** Single letters can get in the way of speech input, so they can be turned off. */
export const lettersOff = signal(stored())
export function setLettersOff(off: boolean): void {
  lettersOff.value = off
  try {
    if (off) localStorage.setItem(OFF, 'yes')
    else localStorage.removeItem(OFF)
  } catch { /* It then lasts until the page is closed. */ }
}

/** One table for the keys and for the list that people read. */
const GROUPS: { name: string; shortcuts: Shortcut[] }[] = [
  { name: 'Move around', shortcuts: [
    { keys: ['Space'], does: 'Play or pause', actions: { ' ': togglePlay } },
    { keys: ['J', 'K', 'L'], does: 'Back 5 s, pause, forward 5 s', actions: {
      j: () => seek(time.value - 5), k: pause, l: () => seek(time.value + 5) } },
    { keys: ['←', '→'], does: 'One frame', actions: {
      ArrowLeft: () => step(-1), ArrowRight: () => step(1) } },
    { keys: ['Shift+←', 'Shift+→'], does: 'One second', actions: {
      'Shift+ArrowLeft': () => seek(time.value - 1),
      'Shift+ArrowRight': () => seek(time.value + 1) } },
  ] },
  { name: 'Cut', shortcuts: [
    { keys: ['I'], does: 'Start a cut', actions: { i: startCut } },
    { keys: ['O'], does: 'End it and add it', actions: { o: endCut } },
    { keys: ['[', ']'], does: 'Start or end the chosen cut here', actions: {
      '[': () => retimeHere('start'), ']': () => retimeHere('end') } },
    { keys: ['↑', '↓'], does: 'Choose a cut', actions: {
      ArrowUp: () => pickNext(-1), ArrowDown: () => pickNext(1) } },
    { keys: ['Alt+↑', 'Alt+↓'], does: 'Move it', actions: {
      'Alt+ArrowUp': () => moveCut(selected.value, selectedIndex.value - 1),
      'Alt+ArrowDown': () => moveCut(selected.value, selectedIndex.value + 1) } },
    { keys: ['Delete'], does: 'Remove it', actions: { Delete: removeCut } },
  ] },
  { name: 'Project', shortcuts: [
    { keys: ['Ctrl+Z'], does: 'Undo', actions: { 'Ctrl+z': undo } },
    { keys: ['Ctrl+Shift+Z'], does: 'Redo', actions: { 'Ctrl+Shift+z': redo } },
    { keys: ['Ctrl+S'], does: 'Export zip', actions: {
      'Ctrl+s': () => { dialog.value = { kind: 'export' } } } },
    { keys: ['?'], does: 'This list', actions: { '?': () => { dialog.value = { kind: 'keys' } } } },
  ] },
]
const ACTIONS = new Map(GROUPS.flatMap(({ shortcuts }) =>
  shortcuts.flatMap(({ actions }) => Object.entries(actions))))

/** The key as in the table. On a Greek or Russian keyboard, letters go by their place. */
function nameOf(event: KeyboardEvent): string {
  let key = event.key
  const place = /^Key([A-Z])$/.exec(event.code)?.[1]
  if (key.length === 1) key = place && !/[a-z]/i.test(key) ? place.toLowerCase() : key.toLowerCase()
  if (key === '?') return key
  return (event.ctrlKey || event.metaKey ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '')
    + (event.shiftKey ? 'Shift+' : '') + key
}

const TYPING = 'input:not([type=checkbox]), textarea, select, [contenteditable]'

export function onKey(event: KeyboardEvent): void {
  // A dialog has the keyboard to itself. AltGr is for typing characters.
  if (dialog.value || event.isComposing) return
  const name = nameOf(event)
  const target = event.target as Element
  if (target.matches(TYPING)) {
    if (event.key === 'Enter' || event.key === 'Escape') (target as HTMLElement).blur()
    if (name !== 'Ctrl+s') return
  }
  if (name === '?' && screen.value.kind !== 'editor') { dialog.value = { kind: 'keys' }; return }
  if (name === 'Ctrl+s' && project.value) event.preventDefault()
  if (screen.value.kind !== 'editor') return
  // A button reached with Tab is pressed by Space and Enter.
  if ((event.key === ' ' || event.key === 'Enter') && target.matches('button:focus-visible')) return
  if (event.key === 'Escape') {
    if (note.value) note.value = null
    else if (mark.value !== null) forgetMark()
    return
  }
  if (lettersOff.value && /^[a-z[\]]$/.test(name)) return
  const action = ACTIONS.get(name)
  if (!action) return
  event.preventDefault()
  // Holding a key repeats a movement, but never adds or removes more.
  if (event.repeat && !/Arrow|^[jl]$|^Ctrl\+(Shift\+)?z$/.test(name)) return
  action()
}

export function ShortcutList() {
  return (
    <>
      <div class="keys">
        {GROUPS.map(({ name, shortcuts }) => (
          <section key={name}>
            <b>{name}</b>
            {shortcuts.map(({ keys, does }) => (
              <div key={does}>
                <span>{does}</span>
                <span class="nowrap">{keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      <label class="check">
        <input type="checkbox" checked={lettersOff.value}
          onChange={(event) => setLettersOff(event.currentTarget.checked)} />
        Turn off shortcuts that are a single letter
      </label>
      <p class="dim small">Everything here also works with the mouse. Shortcuts pause while you type.</p>
    </>
  )
}
