/** The right side in Notes: what should happen in the chosen cut, and the prompt for an agent. */
import { useEffect, useRef } from 'preact/hooks'
import { setNote } from '../model/edit.ts'
import type { Part } from '../model/project.ts'
import { formatTime } from '../model/time.ts'
import { promptFor } from '../script/prompt.ts'
import { copy } from './panel.ts'
import { clip, edit, newest, project, readOnly, selectedIndex } from './studio.ts'

export function Notes() {
  const { id, parts } = clip.value!
  const prompt = promptFor(project.value!, id)
  if (prompt === null)
    return <p class="box dim alone">Mark a cut first. Then say here what should happen in it.</p>
  const part = parts[selectedIndex.value]
  return (
    <>
      <div class="box alone">
        {part ? <Note key={part.id} part={part} />
          : <p class="dim">Choose a cut on the left to write its note.</p>}
      </div>
      <div class="box row about-script">
        <h2 class="grow">Prompt for your agent</h2>
        <button class="btn" onClick={() => copy('Prompt', prompt)}>Copy</button>
      </div>
      <div class="scroll paper" tabIndex={0} role="region" aria-label="Prompt">
        <div class="code prompt">{prompt}</div>
      </div>
    </>
  )
}

function Note({ part }: { part: Part }) {
  const field = useRef<HTMLTextAreaElement>(null)
  // After a cut was marked, the next thing is to say what it is for.
  const isNew = newest.value === part.id
  useEffect(() => {
    if (!isNew) return
    newest.value = null
    field.current!.focus()
  }, [isNew])
  return (
    <>
      <h2>Cut {selectedIndex.value + 1} <span class="dim num">
        {formatTime(part.start)} – {formatTime(part.end)}</span></h2>
      <div class="row small dim">
        <label class="grow" for="cut-note">What should happen in this cut?</label>
        {!readOnly.value && <span><kbd>Esc</kbd> when done</span>}
      </div>
      <textarea id="cut-note" ref={field} class="field words" rows={4} value={part.note ?? ''}
        readOnly={readOnly.value} placeholder="Zoom in where the blue sphere jumps"
        onInput={(event) => {
          const { value } = event.currentTarget
          edit((from) => setNote(from, clip.value!.id, part.id, value), `${part.id}.note`)
        }} />
    </>
  )
}
