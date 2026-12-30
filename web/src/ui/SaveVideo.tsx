/** The dialog that saves the finished clip as an MP4. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { SaveProgress } from '../render/save.ts'
import { Box, close, InDownloads, Problem } from './Dialogs.tsx'
import { freeRoom, type Handed, handOver, newDraft } from './handover.ts'
import { showSpot } from './panel.ts'
import { lookForFile } from './player.ts'
import { NotLoaded, obstacles, prepare, type Obstacle, type Ready } from './saving.ts'
import { chooseAnother, clip, dialog, explain, project, say, saving } from './studio.ts'
import { setTitle, titleUntilBack } from './tabTitle.ts'
import { pause, whyNotLoaded } from './views.ts'
import { count, lengthText, seconds, sizeText } from './words.ts'

type State =
  | { kind: 'checking' }
  | { kind: 'stopped'; text: string; again: boolean }
  | { kind: 'ready'; ready: Ready }
  | { kind: 'saving'; name: string }
  | { kind: 'saved'; handed: Handed; bytes: number; duration: number }
  | { kind: 'failed'; message: string }

// TODO: true once a save is known to go on at a useful speed in a tab that is hidden.
const GOES_ON_WHILE_HIDDEN = false as boolean
const shareOf = ({ frames, frameCount }: SaveProgress) => frameCount ? frames / frameCount : 0
const percent = (share: number) => `${Math.floor(share * 100)}%`

const exportZip = () => { dialog.value = { kind: 'export' } }

export function SaveVideo() {
  const [state, setState] = useState<State>({ kind: 'checking' })
  const [progress, setProgress] = useState<SaveProgress | null>(null)
  const cancel = useRef(new AbortController())
  const live = useRef(true)

  const check = async () => {
    setState({ kind: 'checking' })
    try {
      const ready = await prepare(project.value!, clip.value!)
      if (live.current) setState({ kind: 'ready', ready })
    } catch (error) {
      const why = error instanceof NotLoaded
        ? await whyNotLoaded("The video can't be saved", 'save the video') : { text: explain(error), again: true }
      if (live.current) setState({ kind: 'stopped', ...why })
    }
  }
  useEffect(() => {
    pause()
    void check()
    return () => {
      live.current = false
      cancel.current.abort()
    }
  }, [])

  const save = async ({ tools, request, check: { duration } }: Ready, name: string) => {
    // A second Enter comes before the dialog has changed.
    if (saving.value) return
    cancel.current = new AbortController()
    setProgress(null)
    setState({ kind: 'saving', name })
    saving.value = true
    setTitle('0% – Saving')
    const draft = await newDraft('.mp4')
    const result = await tools.saveClip({ ...request, target: draft?.handle ?? null },
      { signal: cancel.current.signal, onProgress: (one) => {
        if (!live.current) return
        setProgress(one)
        setTitle(`${percent(shareOf(one))} – Saving`)
      } })
    const video = result.saved ? result.video ?? await draft!.handle.getFile() : null
    saving.value = false
    if (!live.current || !result.saved && result.why.type === 'cancelled') setTitle()
    else titleUntilBack(result.saved ? 'Video is ready' : 'No video')
    if (!live.current || !video) await draft?.discard()
    if (!live.current) return
    if (result.saved) {
      setState({ kind: 'saved', handed: handOver(video!, name, draft), bytes: result.bytes, duration })
    } else if (result.why.type === 'cancelled') {
      close()
      say(result.message)
    } else {
      // If the recording is gone, the editor says so once this is closed.
      if (result.why.type.startsWith('file-')) lookForFile()
      setState({ kind: 'failed', message: result.message })
    }
  }

  switch (state.kind) {
    case 'checking': return (
      <Box key="checking" title="Save video">
        <p class="dim">Looking at the clip…</p>
        <div class="end"><button class="btn quiet" onClick={close}>Cancel</button></div>
      </Box>
    )
    case 'stopped': return (
      <Box key="stopped" title="Save video">
        <Problem text={state.text} />
        <div class="end">
          <button class="btn quiet" onClick={close}>Close</button>
          {state.again && <button class="btn main" onClick={() => void check()}>Try again</button>}
        </div>
      </Box>
    )
    case 'ready': return <Ask key="ready" ready={state.ready} save={(name) => save(state.ready, name)} />
    case 'saving': return (
      <Saving key="saving" name={state.name} progress={progress} cancel={() => cancel.current.abort()} />
    )
    case 'saved': return (
      <Box key="saved" title="The video is ready">
        <InDownloads handed={state.handed} />
        <p class="num">{lengthText(state.duration)} long, {sizeText(state.bytes)}</p>
        <p class="dim">To keep the project somewhere other than this browser, export the zip too.</p>
        <div class="end">
          <button class="btn" onClick={exportZip}>Export zip</button>
          <button class="btn main" onClick={close}>Keep editing</button>
        </div>
      </Box>
    )
    case 'failed': return (
      <Box key="failed" title="The video wasn't saved">
        <Problem text={state.message} />
        <p>Your project is safe.</p>
        <div class="end">
          <button class="btn quiet" onClick={close}>Close</button>
          <button class="btn" onClick={exportZip}>Export zip</button>
          <button class="btn main" onClick={() => void check()}>Try again</button>
        </div>
      </Box>
    )
  }
}

function Ask({ ready, save }: {
  ready: Ready; save: (name: string) => void
}) {
  const { request, check, tools } = ready
  const { width, height, duration, frameCount, bytes, skipsDenoise } = check
  const [free, setFree] = useState<number | null>(null)
  useEffect(() => { void freeRoom().then(setFree) }, [])
  const field = useRef<HTMLInputElement>(null)
  const of = request.project.clips.find((one) => one.id === request.clipId)!
  const ways = obstacles(check.problems, request.project, of, tools.problemInWords)
  const blocked = ways.length > 0
  const wordless = [of.finish, ...of.parts.map((one) => one.effects)].flat()
    .filter((one) => one.type === 'text' && !one.words.trim()).length

  const start = () => {
    if (!blocked) save(`${tools.safeName(field.current!.value.trim().replace(/\.mp4$/i, ''))}.mp4`)
  }
  return (
    <Box title="Save video">
      <p>One MP4 to watch and share.</p>
      {blocked && (
        <div class="hint" role="group" aria-labelledby="first">
          <b id="first">{ways.length === 1 ? 'Fix this first:' : 'Fix these first:'}</b>
          <ul class="plain">{ways.map((one, at) => <Way key={one.text} {...one} first={at === 0} />)}</ul>
        </div>
      )}
      {skipsDenoise && <p>The saved video won't have Reduce noise. To get it, export the zip and run
        its script with make-video.sh.</p>}
      {wordless > 0 && <p>{count(wordless, 'text')} {wordless === 1
        ? 'has no words and is left out.' : 'have no words and are left out.'}</p>}
      {!blocked && free !== null && free < bytes && <p>There may not be enough room: the video can take up
        to {sizeText(bytes)}, and this browser has {sizeText(free)} left. Free some disk space first.</p>}
      {!blocked && (
        <dl class="facts">
          <dt><label for="video-name">File name</label></dt>
          <dd class="row"><input id="video-name" ref={field} class="field grow" defaultValue={ready.name}
            maxLength={100} autocomplete="off" spellcheck={false}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              start()
            }} /> .mp4</dd>
          <dt>Length</dt><dd class="num">{lengthText(duration)}</dd>
          <dt>Picture</dt><dd class="num">{width}×{height}{height > width && ', vertical'}, {
            Number((frameCount / duration).toFixed(2))} fps</dd>
          <dt>File size</dt><dd class="num">up to about {sizeText(bytes)}</dd>
        </dl>
      )}
      <div class="end">
        <button class="btn quiet" onClick={close}>Cancel</button>
        {(skipsDenoise || ways.some((one) => one.way === 'zip'))
          && <button class="btn" onClick={exportZip}>Export zip instead</button>}
        <button class="btn main" disabled={blocked} onClick={start}>Save video</button>
      </div>
    </Box>
  )
}

/** Something that has to be put right first, and the way there. */
function Way({ text, link, at, way, first }: Obstacle & { first: boolean }) {
  return (
    <li>{text}{at && <> <button class="link" data-first={first || undefined}
      onClick={() => { close(); showSpot(clip.value!.id, at) }}>{link}</button></>}
      {way === 'recording' && <> <button class="link" data-first={first || undefined}
        onClick={() => { close(); void chooseAnother() }}>Choose another file</button></>}</li>
  )
}

function Saving({ name, progress, cancel }: { name: string; progress: SaveProgress | null; cancel: () => void }) {
  const [stopping, setStopping] = useState(false)
  // Minutes of work must not go with one key: only the button stops it.
  useLayoutEffect(() => {
    const stay = (event: KeyboardEvent) => { if (event.key === 'Escape') event.preventDefault() }
    addEventListener('keydown', stay, { capture: true })
    return () => removeEventListener('keydown', stay, { capture: true })
  }, [])
  const { stage = 'preparing', secondsLeft = null } = progress ?? {}
  const share = progress ? shareOf(progress) : 0
  const finishing = stage === 'finishing'
  return (
    <Box title={`Saving ${name}`} onCancel={() => {}}>
      <div class="stack">
        <progress max={1} value={share} aria-label="Saving" />
        <p class="num">{stopping ? 'Stopping…' : finishing ? 'Finishing the file…'
          : stage === 'preparing' ? 'Getting ready…' : (
            <><b>{percent(share)}</b> <span class="dim">{secondsLeft !== null
              && `About ${seconds(Math.max(1, Math.round(secondsLeft)))} left`}</span></>
          )}</p>
      </div>
      <p class="dim">{GOES_ON_WHILE_HIDDEN ? 'You can use other tabs. Closing this one stops the save.'
        : 'Keep this tab open. Closing it stops the save.'}</p>
      <div class="end"><button class="btn" disabled={stopping || finishing}
        onClick={() => { setStopping(true); cancel() }}>Cancel</button></div>
    </Box>
  )
}
