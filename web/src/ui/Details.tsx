import { useRef } from 'preact/hooks'
import type { Id, Part } from '../model/project.ts'
import { cutLength, formatTime, partLength } from '../model/time.ts'
import { Effects, WholeClip } from './Effects.tsx'
import { Notes } from './Notes.tsx'
import { tab } from './panel.ts'
import { ScriptPanel } from './ScriptPanel.tsx'
import { clip, leaveCut, project, readOnly, retime, retimeHere, say, selectedIndex, wholeChosen } from './studio.ts'
import { fullTime, seconds, typedTime } from './words.ts'

function choose(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  event.stopPropagation()
  tab.value = tab.value === 'effects' ? 'script' : 'effects'
  document.getElementById(`tab-${tab.value}`)?.focus()
}

/** The right side: what is chosen on the left and its effects, or the script. Or the notes. */
export function Details() {
  return (
    <section class="right" aria-label="Details" onClickCapture={leaveCut} onKeyDownCapture={leaveCut}>
      {tab.value === 'notes' ? <Notes /> : <Tabs />}
    </section>
  )
}

function Tabs() {
  return (
    <>
      <div class="phead">
        <div class="seg" role="tablist" onKeyDown={choose}>
          {(['effects', 'script'] as const).map((one) => (
            <button key={one} id={`tab-${one}`} role="tab" aria-selected={tab.value === one}
              tabIndex={tab.value === one ? 0 : -1} aria-controls="details"
              onClick={() => { tab.value = one }}>{one === 'effects' ? 'Effects' : 'Script'}</button>
          ))}
        </div>
      </div>
      <div id="details" class="panel" role="tabpanel" aria-labelledby={`tab-${tab.value}`}>
        {tab.value === 'effects' ? <Chosen /> : <ScriptPanel />}
      </div>
    </>
  )
}

function Chosen() {
  const part = clip.value!.parts[selectedIndex.value]
  if (!part && !wholeChosen.value)
    return <p class="box dim">The times and effects of a cut show here once you mark one.</p>
  return (
    <div class="scroll">
      <div class="box">
        {part ? <CutTimes part={part} /> : <WholeClip of={clip.value!} />}
        <Effects />
      </div>
    </div>
  )
}

function CutTimes({ part }: { part: Part }) {
  const { media } = project.value!
  const [length, plays] = [seconds(cutLength(part, media)), seconds(partLength(part, media))]
  return (
    <>
      <h2>Cut {selectedIndex.value + 1} <span class="dim num">
        {length === plays ? length : `${length} of recording, plays for ${plays}`}</span></h2>
      <div class="times">
        <TimeField key={`${part.id} start`} id={part.id} edge="start" label="Start" shortcut="[" at={part.start} />
        <TimeField key={`${part.id} end`} id={part.id} edge="end" label="End" shortcut="]" at={part.end} />
      </div>
    </>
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
