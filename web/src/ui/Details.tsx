import { signal } from '@preact/signals'
import { useRef } from 'preact/hooks'
import type { Id } from '../model/project.ts'
import { formatTime, partLength } from '../model/time.ts'
import { ScriptPanel } from './ScriptPanel.tsx'
import { clip, readOnly, retime, retimeHere, say, selectedIndex } from './studio.ts'
import { fullTime, seconds, typedTime } from './words.ts'

export const tab = signal<'cut' | 'script'>('cut')

/** The right side: the chosen cut, or the script. */
export function Details() {
  const choose = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    tab.value = tab.value === 'cut' ? 'script' : 'cut'
    document.getElementById(`tab-${tab.value}`)?.focus()
  }
  return (
    <section class="right" aria-label="Details">
      <div class="phead">
        <div class="seg" role="tablist" onKeyDown={choose}>
          {(['cut', 'script'] as const).map((one) => (
            <button key={one} id={`tab-${one}`} role="tab" aria-selected={tab.value === one}
              tabIndex={tab.value === one ? 0 : -1} aria-controls="details"
              onClick={() => { tab.value = one }}>{one === 'cut' ? 'Cut' : 'Script'}</button>
          ))}
        </div>
      </div>
      <div id="details" class="panel" role="tabpanel" aria-labelledby={`tab-${tab.value}`}>
        {tab.value === 'cut' ? <CutTimes /> : <ScriptPanel />}
      </div>
    </section>
  )
}

function CutTimes() {
  const part = clip.value!.parts[selectedIndex.value]
  if (!part)
    return <p class="box dim">The start and end of a cut show here once you mark one.</p>
  return (
    <div class="box">
      <h2>Cut {selectedIndex.value + 1} <span class="dim num">{seconds(partLength(part))}</span></h2>
      <div class="times">
        <TimeField key={`${part.id} start`} id={part.id} edge="start" label="Start" shortcut="[" at={part.start} />
        <TimeField key={`${part.id} end`} id={part.id} edge="end" label="End" shortcut="]" at={part.end} />
      </div>
    </div>
  )
}

function TimeField({ id, edge, label, shortcut, at }:
  { id: Id; edge: 'start' | 'end'; label: string; shortcut: string; at: number }) {
  const before = useRef('')
  const apply = (event: { currentTarget: HTMLInputElement }) => {
    const field = event.currentTarget
    const typed = field.value
    field.value = fullTime(at)
    if (typed === before.current) return
    const to = typedTime(typed)
    if (to === null) return say('Type a time like 31:09 or 31:09.5.', { bad: true })
    retime(edge, to, `at ${formatTime(to)}`, id)
  }
  return (
    <div>
      <div class="row">
        <label class="small dim" for={`cut-${edge}`}>{label}</label>
        {!readOnly.value && (
          <button class="btn quiet" title={`${label} this cut at the current moment`}
            onClick={() => retimeHere(edge)}>Use now <kbd>{shortcut}</kbd></button>
        )}
      </div>
      <input id={`cut-${edge}`} class="field num" value={fullTime(at)} disabled={readOnly.value}
        autocomplete="off" spellcheck={false} onBlur={apply}
        onKeyDown={(event) => {
          // The page's own handler then leaves the field.
          if (event.key === 'Escape') event.currentTarget.value = before.current
        }}
        onFocus={(event) => {
          before.current = event.currentTarget.value
          event.currentTarget.select()
        }} />
    </div>
  )
}
