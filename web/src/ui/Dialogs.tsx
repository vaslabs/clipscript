import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { type Font, fontName } from '../model/fonts.ts'
import { type Media, ProjectError, withoutSpareFonts } from '../model/project.ts'
import type { ProjectSummary } from '../store/db.ts'
import type { ExportResult, ImportResult } from '../store/zip.ts'
import { kindAt, whyNoScript } from '../script/why.ts'
import { openExtra } from './extras.ts'
import { fetchFonts, fontsIn } from './fonts.ts'
import { broken, listed, missingIn } from './kept.ts'
import { scriptOf, showSpot, spotsOf } from './panel.ts'
import { SaveVideo } from './SaveVideo.tsx'
import { type Draft, freeRoom, type Handed, handOver, newDraft } from './handover.ts'
import { ShortcutList } from './Shortcuts.tsx'
import {
  chooseFile, clip, cutCount, deleteForGood, dialog, explain, fileFor, note, openImported, project, quiet, rename,
  say, sayHanded, unreadable, wasExported,
} from './studio.ts'
import { count, sizeText } from './words.ts'

export const close = () => { dialog.value = null }

export function Dialogs() {
  const now = dialog.value
  if (!now) return null
  switch (now.kind) {
    case 'keys': return (
      <Box title="Shortcuts" wide>
        <ShortcutList />
        <div class="end"><button class="btn main" onClick={close}>Close</button></div>
      </Box>
    )
    case 'about': return <About />
    case 'rename': return <Rename what={now.what} />
    case 'export': return <ExportZip />
    case 'save': return <SaveVideo />
    case 'delete': return <Delete project={now.project} />
    case 'import': return <ImportZip key={now.file.name} file={now.file} />
  }
}

/** The browser's own dialog keeps the focus inside, and gives it back at the end. */
export function Box({ title, wide, onCancel = close, children }:
  { title: string; wide?: boolean; onCancel?: () => void; children: ComponentChildren }) {
  const box = useRef<HTMLDialogElement>(null)
  // Before the next key press, so that Ctrl+S and a quick Enter work.
  useLayoutEffect(() => {
    const element = box.current!
    element.showModal()
    // While there is nothing to confirm yet, Enter must not press Cancel instead.
    const first = element.querySelector<HTMLElement>('[data-first], .btn.main:not(:disabled)')
      ?? element.querySelector('h2')
    first?.focus()
    return () => element.close()
  }, [])
  return (
    <dialog ref={box} class={`dlg ${wide ? 'wide' : ''}`} aria-labelledby="dialog-title"
      onCancel={(event) => { event.preventDefault(); onCancel() }}>
      <h2 id="dialog-title" tabIndex={-1}>{title}</h2>
      {children}
    </dialog>
  )
}

const MEDIABUNNY = 'https://github.com/Vanilagy/mediabunny/tree/v1.66.8'
const FFMPEG = 'https://github.com/FFmpeg/FFmpeg/tree/60a2818f76dcd1fee3155b1791304af104a0fc1b'

function Out({ to, children }: { to: string; children: ComponentChildren }) {
  return <a class="link" target="_blank" rel="noreferrer" href={to}>{children}</a>
}

function About() {
  return (
    <Box title="About Clipscript Studio">
      <p>Your files stay on this computer. Projects are kept in this browser, and clearing its data
        for this site deletes them. Export the zip to keep a copy.</p>
      <ul class="about">
        <li><b>Clipscript Studio</b>, © 2026 Vasilis Nicolaou. <Out to="licence-clipscript.txt">MIT
          licence</Out> · <Out to="https://github.com/vaslabs/clipscript">Source</Out></li>
        <li><b>Mediabunny 1.66.8</b> reads and writes video files. MPL-2.0,
          unmodified. <Out to={MEDIABUNNY}>Source</Out></li>
        <li><b>Mediabunny AAC encoder 1.66.8</b> writes sound. MPL-2.0,
          unmodified. <Out to={`${MEDIABUNNY}/packages/aac-encoder`}>Source and build
          commands</Out></li>
        <li><b>FFmpeg</b> is inside that encoder. LGPL-2.1 or later, unmodified, from commit
          60a2818f76dc. <Out to={FFMPEG}>Source</Out> · <Out to="licence-ffmpeg.txt">LGPL
          text</Out> · <Out to="licence-ffmpeg-notes.txt">FFmpeg's licence notes</Out></li>
        <li><b>Montserrat</b> is the font of texts, with Greek letters from <b>Open Sans</b>. SIL Open
          Font Licence 1.1. Licences: <Out to="licence-montserrat.txt">Montserrat</Out> · <Out
          to="licence-opensans.txt">Open Sans</Out></li>
        <li><b>Narrow</b> is Fira Sans Extra Condensed, <b>Comic</b> is Comic Relief, <b>Classic</b> is
          Literata and <b>Retro</b> is Press Start 2P. SIL Open Font Licence 1.1.
          Licences: <Out to="licence-firasans.txt">Fira Sans</Out> · <Out
          to="licence-comicrelief.txt">Comic Relief</Out> · <Out
          to="licence-literata.txt">Literata</Out> · <Out to="licence-pressstart2p.txt">Press Start 2P</Out></li>
        <li><Out to="licences.txt">Licences of everything else inside</Out></li>
      </ul>
      <div class="end"><button class="btn main" onClick={close}>Close</button></div>
    </Box>
  )
}

function Rename({ what }: { what: 'project' | 'clip' }) {
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    quiet()
    field.current!.select()
  }, [])
  const save = () => { if (rename(what, field.current!.value)) close(); else field.current!.focus() }
  return (
    <Box title={`Rename ${what}`}>
      <label class="stack">Name
        <input ref={field} data-first class="field" maxLength={100}
          defaultValue={(what === 'project' ? project.value : clip.value)!.name}
          onKeyDown={(event) => { if (event.key === 'Enter') save() }} />
      </label>
      <Problem text={note.value?.bad ? note.value.text : null} />
      <div class="end">
        <button class="btn quiet" onClick={close}>Cancel</button>
        <button class="btn main" onClick={save}>Rename</button>
      </div>
    </Box>
  )
}

function Delete({ project: { id, name, cuts, damaged } }: { project: ProjectSummary }) {
  const [problem, setProblem] = useState<string | null>(null)
  const remove = () => deleteForGood(id).then(close, (error: unknown) => setProblem(explain(error)))
  return (
    <Box title="Delete this project?">
      <p><b class="name">{name}</b>{damaged ? " can't be opened"
        : `, ${count(cuts, 'cut')}`}. This can't be undone. Your recording stays where it is.</p>
      <Problem text={problem} />
      <div class="end">
        <button class="btn quiet" data-first onClick={close}>Cancel</button>
        <button class="btn main" onClick={remove}>Delete project</button>
      </div>
    </Box>
  )
}

/** What went wrong, where a dialog covers the usual line for it. */
export function Problem({ text }: { text?: string | null }) {
  return <div role="alert">{text && <p class="hint bad">{text}</p>}</div>
}

/** The clips without a script, and a way to what is in the way. */
function NoScript({ all }: { all: boolean }) {
  const found = project.value!.clips.flatMap((one) => {
    const problem = scriptOf(project.value!, one.id)
    return typeof problem !== 'string' && (all || problem.at) ? [{ one, problem }] : []
  })
  if (!found.length) return null
  return (
    <div class={all ? '' : 'hint'}>
      <p>These clips are in the project but have no script:</p>
      <ul>{found.map(({ one, problem }) => {
        const { at } = problem
        return (
          <li key={one.id}><b>{one.name}</b>: {whyNoScript(one, problem)}{at && <> <button class="link"
            onClick={() => { close(); showSpot(one.id, at) }}>
            Show this {kindAt(one, at)}</button></>}</li>
        )
      })}</ul>
    </div>
  )
}

/** Music and logos that can't go into the zip, because this browser doesn't have them. */
/** Says no more than is known: the browser may have blocked or cancelled it. */
export function InDownloads({ handed }: { handed: Handed }) {
  useEffect(() => handed.letGo, [handed])
  return (
    <p>{handed.name} is in your browser's downloads. <button class="link"
      onClick={handed.again}>Download again</button></p>
  )
}

function NotHere({ files, text }: { files: Media[]; text: string }) {
  const spots = spotsOf(project.value!.clips, files)
  const [first] = spots
  return (
    <p class="hint">{text} {first && <button class="link"
      onClick={() => { close(); showSpot(first.id, first.at) }}>
      {spots.length === 1 ? 'Show it' : 'Show the first'}</button>}</p>
  )
}

function ExportZip() {
  const { media, clips } = withoutSpareFonts(project.value!)
  const recording = media.find((one) => one.kind === 'recording')
  const absent = missingIn(project.value!)
  const extras = media.filter((one) => one.kind !== 'recording')
  const unread = extras.filter((one) => !absent.includes(one) && broken.value.has(one.id))
  const others = extras.filter((one) => !absent.includes(one) && !unread.includes(one))
  useEffect(() => {
    // Without that part of the editor, it isn't known. Exporting works all the same.
    if (others.length) import('./engine.ts').then(({ openMusic }) =>
      Promise.all(others.map((one) => openExtra(one, openMusic)))).catch((error: unknown) => console.warn(error))
  }, [])
  const [include, setInclude] = useState(false)
  const [share, setShare] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const cancel = useRef(new AbortController())
  const [done, setDone] = useState<(ExportResult & { handed: Handed; unchecked: Font[] }) | null>(null)
  const started = useRef(false)

  const start = async () => {
    // A second Enter comes before the button is off.
    if (started.current) return
    started.current = true
    setProblem(null)
    setShare(0)
    cancel.current = new AbortController()
    const { signal } = cancel.current
    const current = project.value!
    let draft: Draft | null = null
    try {
      const { exportZip, safeName } = await import('../store/zip.ts')
      const needed = [...others, ...(include && recording ? [recording] : [])]
        .reduce((sum, one) => sum + one.size, 0)
      const free = await freeRoom()
      if (free !== null && free < needed) throw new DOMException('too little room', 'QuotaExceededError')
      draft = await newDraft('.zip')
      // Their texts are only checked once they are here.
      const unchecked = await fetchFonts(fontsIn(current.clips))
      const result = await exportZip(current, fileFor, {
        includeRecording: include, onProgress: setShare, signal,
        ...(draft && { writable: await draft.handle.createWritable() }),
      })
      wasExported(current)
      const handed = handOver(result.blob ?? await draft!.handle.getFile(), `${safeName(current.name)}.zip`, draft)
      if (result.skipped.length || result.missing.length || unchecked.length) setDone({ ...result, handed, unchecked })
      else {
        close()
        sayHanded(handed)
      }
    } catch (error) {
      await draft?.discard()
      if (signal.aborted) {
        close()
        say('Stopped. No zip was saved.')
        return
      }
      const gone = include ? await unreadable() : null
      setProblem(gone ? `${gone} was changed, moved or deleted after you opened it, so no zip was`
        + ' saved. Choose it again, or export without it.' : zipProblem(error))
    }
    started.current = false
    setShare(null)
  }

  if (done) return (
    <Box title="The zip is ready">
      <InDownloads handed={done.handed} />
      {done.missing.length > 0 && <p class="hint">Not inside, because the browser couldn't read
        them: {done.missing.map((one) => one.name).join(', ')}.</p>}
      {done.unchecked.length > 0 && <p class="hint">Not checked, because their fonts didn't load: texts
        in {done.unchecked.map((one) => fontName(one, project.value!.media)).join(', ')}. The script says so if one doesn't fit.</p>}
      {done.skipped.length > 0 && <NoScript all />}
      <div class="end"><button class="btn main" onClick={close}>Close</button></div>
    </Box>
  )
  const unwritten = clips.some(({ id }) => typeof scriptOf(project.value!, id) !== 'string')
  const wordless = clips.flatMap(({ finish, parts }) => [finish, ...parts.map((one) => one.effects)])
    .flat().filter((one) => one.type === 'text' && !one.words.trim()).length
  const busy = share !== null
  // While it writes, this only asks to stop. The dialog closes once nothing is left behind.
  const stop = () => { if (busy) cancel.current.abort(); else close() }
  return (
    <Box title="Export zip" onCancel={stop}>
      <p>Keeps the whole project in one file, to back up, send, or run on the command line.{cutCount.value > 0 && <> To
        watch or share the clip, <button class="link" disabled={busy}
          onClick={() => { dialog.value = { kind: 'save' } }}>save the video</button> instead.</>}</p>
      <dl class="facts">
        <dt>Included</dt>
        <dd>{unwritten ? count(clips.length, 'clip')
          : clips.length === 1 ? '1 clip, with its script' : `${clips.length} clips, each with its script`}
          {others.map((one) => <div key={one.id}>{one.name} ({sizeText(one.size)})</div>)}</dd>
      </dl>
      {absent.length > 0 && <NotHere files={absent}
        text={`Missing here, so not in the zip: ${listed(absent)}.`} />}
      {unread.length > 0 && <NotHere files={unread}
        text={`Can't be read: ${listed(unread)}. The script may stop there.`} />}
      <NoScript all={false} />
      {wordless > 0 && <p class="hint">{count(wordless, 'text')} {wordless === 1
        ? 'has no words and is left out.' : 'have no words and are left out.'}</p>}
      {recording && (
        <div>
          <label class="check">
            <input type="checkbox" checked={include} disabled={busy}
              onChange={(event) => setInclude(event.currentTarget.checked)} />
            <span>Include {recording.name} ({sizeText(recording.size)})</span>
          </label>
          <p class="small dim">Without it, whoever opens the zip needs their own copy
            of {recording.name}.</p>
        </div>
      )}
      <p class="small dim">Opening the zip here restores everything. Changes made to the scripts
        aren't read back.</p>
      <Problem text={problem} />
      {busy && <progress max={1} value={share} aria-label="Exporting" />}
      <div class="end">
        <button class="btn quiet" onClick={stop}>Cancel</button>
        <button class="btn main" data-first disabled={busy} onClick={start}>
          {busy ? 'Exporting…' : 'Export zip'}</button>
      </div>
    </Box>
  )
}

function zipProblem(error: unknown): string {
  if ((error as Error).name === 'QuotaExceededError')
    return "There isn't enough room to make the zip. Free some disk space, and try again."
  return (error as Error).name === 'ZipError' ? (error as Error).message : explain(error)
}

function ImportZip({ file }: { file: File }) {
  const [found, setFound] = useState<ImportResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    import('../store/zip.ts').then(({ importZip }) => importZip(file)).then(
      (result) => { if (live) setFound(result) },
      (error: unknown) => {
        if (live) setProblem(error instanceof ProjectError ? error.message : zipProblem(error))
      })
    return () => { live = false }
  }, [file])

  const confirm = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (found && document.activeElement?.matches('dialog, h2')) confirm.current?.focus()
  }, [found])

  if (problem) return (
    <Box key="problem" title="Can't import this zip">
      <p><b class="name">{file.name}</b></p>
      <Problem text={problem} />
      <p>Nothing was changed.</p>
      <div class="end">
        <button class="btn quiet" onClick={close}>Close</button>
        <button class="btn main" onClick={() => { close(); void chooseFile('zip') }}>
          Choose another zip</button>
      </div>
    </Box>
  )
  const open = async () => {
    setBusy(true)
    try {
      await openImported(found!.project, found!.files)
    } catch (error) {
      setProblem(explain(error))
    }
  }
  const recording = found?.missing.find((one) => one.media.kind === 'recording')?.media
  return (
    <Box key="found" title="Import a project">
      <p><b class="name">{file.name}</b><br />
        <span class="dim">{found ? contents(found) : 'Reading it…'}</span></p>
      <p>It opens as a new project. Nothing you have is replaced.</p>
      {found?.missing.map(({ media, reason }) => reason
        && <p key={media.id} class="hint"><b class="name">{media.name}</b>: {reason}</p>)}
      {recording && <p class="dim">Next, choose {recording.name} on this computer.</p>}
      <div class="end">
        <button class="btn quiet" onClick={close}>Cancel</button>
        <button ref={confirm} class="btn main" disabled={!found || busy} onClick={open}>Import</button>
      </div>
    </Box>
  )
}

function contents({ project: { clips, media }, missing }: ImportResult): string {
  const inside = media.filter((one) => !missing.some((gone) => gone.media.id === one.id))
  const list = [count(clips.length, 'clip'), ...inside.map((one) => one.name)].join(', ')
  return `${list}.${missing.length ? ` Not included: ${missing.map((one) => one.media.name).join(', ')}.` : ''}`
}
