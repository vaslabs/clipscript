import { useEffect, useRef } from 'preact/hooks'
import { CutList } from './CutList.tsx'
import { Details } from './Details.tsx'
import { Dialogs } from './Dialogs.tsx'
import { tab, takeFile } from './panel.ts'
import { answered, dropped, setInput } from './files.ts'
import { Icon } from './icons.tsx'
import { unstoredIn } from './kept.ts'
import { type Item, Menu } from './Menu.tsx'
import { Projects } from './Projects.tsx'
import { Recording } from './Recording.tsx'
import { onKey } from './Shortcuts.tsx'
import {
  chooseFile, clip, dialog, explain, goHome, newest, project, readOnly, redo, saved, say, screen,
  steps, undo,
} from './studio.ts'
import { Timeline } from './Timeline.tsx'
import './style.css'

export function App() {
  useEffect(() => {
    // Chrome's own dialog would save the page. A menu or dialog may be open, so this comes first.
    const noPage = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') event.preventDefault()
    }
    document.addEventListener('keydown', noPage, { capture: true })
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', noPage, { capture: true })
      document.removeEventListener('keydown', onKey)
    }
  }, [])
  const editing = screen.value.kind === 'editor' && project.value
  return (
    <>
      <TopBar />
      <Banner />
      {editing ? (
        <main class={`editor ${tab.value === 'effects' ? '' : 'script'}`}>
          <CutList />
          <Recording />
          <Details />
          <Timeline />
        </main>
      ) : <main class="scroll"><Projects /></main>}
      <Dialogs />
      <FileInput />
    </>
  )
}

function projectItems(): Item[] {
  const open: Item[] = [
    { text: 'Open a recording', run: () => void chooseFile('video') },
    { text: 'Import a zip', run: () => void chooseFile('zip') },
    'line',
    { text: 'About and licences', run: () => { dialog.value = { kind: 'about' } } },
  ]
  if (!project.value) return open
  const own: Item[] = [{ text: 'All projects', run: () => void goHome() }, ...open]
  if (!readOnly.value)
    own.unshift({ text: 'Rename project', run: () => { dialog.value = { kind: 'rename', what: 'project' } } })
  return own
}

function TopBar() {
  const editing = screen.value.kind === 'editor' && project.value
  return (
    <header>
      <Menu className="btn quiet name" items={projectItems}>
        <span class="ell">{project.value?.name ?? 'Clipscript Studio'}</span>
      </Menu>
      {editing && <Modes />}
      <span class="grow" />
      {editing && (
        <>
          <Saved />
          {!readOnly.value && (
            <>
              <button class="ico" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={undo}
                disabled={!steps.value.undo}><Icon name="undo" /></button>
              <button class="ico" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={redo}
                disabled={!steps.value.redo}><Icon name="redo" /></button>
            </>
          )}
        </>
      )}
      <button class="btn quiet" onClick={() => { dialog.value = { kind: 'keys' } }}>
        Shortcuts <kbd>?</kbd></button>
      {editing && (
        <>
          <span class="sep" />
          <button class="btn" title="The whole project, to back up or go on elsewhere (Ctrl+S)"
            onClick={() => { dialog.value = { kind: 'export' } }}>Export zip</button>
          <button class="btn main" disabled={!clip.value?.parts.length}
            title={clip.value?.parts.length ? 'The finished clip as an MP4, to watch and share' : 'Mark a cut first'}
            onClick={() => { dialog.value = { kind: 'save' } }}>Save video</button>
        </>
      )}
    </header>
  )
}

function work(on: 'effects' | 'notes'): void {
  newest.value = null
  tab.value = on
}

/** Both work on the same cuts. */
function Modes() {
  const notes = tab.value === 'notes'
  return (
    <div class="seg" role="group" aria-label="What to work on">
      <button aria-pressed={!notes} title="Set the effects yourself"
        onClick={() => { if (notes) work('effects') }}>Edit</button>
      <button aria-pressed={notes} title="Say what should happen, and get a prompt for your agent"
        onClick={() => work('notes')}>Notes</button>
    </div>
  )
}

function Saved() {
  const [file] = readOnly.value || saved.value.kind !== 'saved' ? [] : unstoredIn(project.value)
  const bad = saved.value.kind === 'failed' || file !== undefined
  const text = readOnly.value ? 'Read-only' : file ? 'Music or logo not saved'
    : { saved: 'Saved in this browser', saving: 'Saving…', failed: 'Not saved' }[saved.value.kind]
  return (
    <span class={`saved ${bad ? 'bad' : ''}`} data-testid="saved"
      {...(file && { title: `This browser couldn't keep ${file.name}. Export the zip before you close this page.` })}>
      <Icon name={bad ? 'warn' : 'ok'} />{text}
    </span>
  )
}

function Banner() {
  const now = saved.value
  if (project.value && now.kind === 'failed') return (
    <div class="banner bad" role="alert">
      <Icon name="warn" />
      <span>Your last changes aren't saved: {now.reason}. Keep this tab open and export the zip.</span>
      <button class="btn" onClick={() => { dialog.value = { kind: 'export' } }}>Export zip</button>
    </div>
  )
  if (project.value && readOnly.value) return (
    <div class="banner" role="status">
      <Icon name="warn" />
      <span>This project is open in another tab. You can look, but not change it here. Close the
        other tab to edit.</span>
    </div>
  )
  return <div />
}

/** For browsers without Chrome's file picker, and for tests. Also takes files dropped anywhere. */
function FileInput() {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const element = input.current!
    setInput(element)
    const cancelled = () => { answered(null) }
    element.addEventListener('cancel', cancelled)
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      document.body.classList.add('dropping')
    }
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) document.body.classList.remove('dropping')
    }
    const drop = (event: DragEvent) => {
      document.body.classList.remove('dropping')
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      if (!dialog.value)
        dropped(event).then(takeFile).catch((error: unknown) => say(explain(error), { bad: true }))
    }
    addEventListener('dragover', over)
    addEventListener('dragleave', leave)
    addEventListener('drop', drop)
    return () => {
      element.removeEventListener('cancel', cancelled)
      removeEventListener('dragover', over)
      removeEventListener('dragleave', leave)
      removeEventListener('drop', drop)
    }
  }, [])
  return (
    <input ref={input} type="file" hidden data-testid="file" onChange={(event) => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file && !answered({ file })) void takeFile({ file })
    }} />
  )
}
