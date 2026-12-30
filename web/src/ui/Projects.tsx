import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { formatTime } from '../model/time.ts'
import { Icon } from './icons.tsx'
import type { Reason } from './player.ts'
import {
  allowAgain, chooseAnother, chooseFile, cutCount, dialog, downloadDamaged, goHome, keepOld, note, openProject, project,
  openAgain, projects, say, screen, startNew, storageProblem, useAnyway,
} from './studio.ts'
import { count, sizeText } from './words.ts'

/** Every screen but the editor itself. */
export function Projects() {
  return <div class="screen">{content()}</div>
}

function content() {
  const now = screen.value
  switch (now.kind) {
    case 'home': return <Home />
    case 'opening': return <Opening key={now.name} name={now.name} size={now.size} />
    case 'cant-play': return <CantPlay {...now} />
    case 'permission': return (
      <Card title={`Allow ${now.media.name} again`}>
        <p>The browser asks each time you come back. <Safe /></p>
        <div class="row">
          <button class="btn main" onClick={allowAgain}>Allow {now.media.name}</button>
          <button class="btn quiet" onClick={() => chooseFile('video')}>Choose a different file</button>
        </div>
      </Card>
    )
    case 'missing': return (
      <Card title={`Choose ${now.media.name}`}>
        <p>This browser can't reach the recording by itself. It may have been moved or
          renamed. <Safe /></p>
        <p class="dim num">It was {sizeText(now.media.size)}{now.media.duration !== undefined
          && `, ${formatTime(now.media.duration)} long`}.</p>
        <div class="row">
          <button class="btn main" onClick={() => chooseFile('video')}>Find the recording</button>
          <button class="btn" onClick={() => { dialog.value = { kind: 'export' } }}>Export zip</button>
        </div>
      </Card>
    )
    case 'unfit': return (
      <Card title="This file doesn't fit your cuts">
        <p>{now.reason} <Safe /></p>
        <dl class="facts num"><dt>Before</dt><dd>{looks(now.media)}</dd></dl>
        <div class="row">
          <Another keep={now.keep} main />
          <button class="btn" onClick={() => { dialog.value = { kind: 'export' } }}>Export zip</button>
        </div>
      </Card>
    )
    case 'different': return (
      <Card title="Is this the same recording?">
        <dl class="facts num">
          <dt>Before</dt><dd>{looks(now.media)}</dd>
          <dt>Now</dt><dd>{looks(now.chosen.file, now.facts)}</dd>
        </dl>
        <p>If it's a different recording, your cuts will show the wrong moments.{now.copy
          && ' If you use this one, keep the file. The copy in this browser will be removed.'}</p>
        <div class="row">
          <button class="btn main" onClick={() => startNew(now.chosen)}>Start a new project</button>
          <button class="btn" onClick={() => useAnyway(now.chosen)}>Use this one anyway</button>
          <Another keep={now.keep} />
        </div>
      </Card>
    )
    case 'lost': return now.why === 'player' ? (
      <Card title={`The browser stopped playing ${now.media.name}`}>
        <p>Opening it again may help. <Safe /></p>
        <div class="row">
          <button class="btn main" onClick={openAgain}>Open it again</button>
          <button class="btn" onClick={chooseAnother}>Choose another file</button>
          <button class="btn" onClick={() => { dialog.value = { kind: 'export' } }}>Export zip</button>
        </div>
      </Card>
    ) : (
      <Card title={`${now.media.name} changed or can't be reached`}>
        <p>It was changed, moved or deleted after you opened it. <Safe /></p>
        <div class="row">
          <button class="btn main" onClick={() => chooseFile('video')}>Choose it again</button>
          <button class="btn" onClick={() => { dialog.value = { kind: 'export' } }}>Export zip</button>
        </div>
      </Card>
    )
    case 'damaged': return (
      <Card title="This project can't be opened">
        <p class="hint bad">{now.reason}</p>
        <p>Nothing was deleted. You can save a copy of what is stored.</p>
        <div class="row">
          <button class="btn main" onClick={() => downloadDamaged(now.id)}>Save a copy</button>
          <button class="btn" onClick={goHome}>All projects</button>
        </div>
      </Card>
    )
    default: return null
  }
}

/** Another file, or back to the one that was open if it still works. */
function Another({ keep, main = false }: { keep: boolean; main?: boolean }) {
  return (
    <>
      <button class={`btn ${main ? 'main' : 'quiet'}`}
        onClick={() => void (keep ? chooseAnother() : chooseFile('video'))}>Choose another file</button>
      {keep && <button class="btn" onClick={() => void keepOld()}>Keep the old file</button>}
    </>
  )
}

/** What tells two files apart. The length is only known once a file was opened. */
function looks(file: { name: string; size: number; lastModified?: number; duration?: number },
  { duration = file.duration }: { duration?: number } = {}): string {
  const date = file.lastModified === undefined ? '' : `, changed ${new Date(file.lastModified)
    .toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`
  return `${file.name}, ${sizeText(file.size)}${duration === undefined ? ''
    : `, ${formatTime(duration)} long`}${date}`
}

function Card({ title, children }: { title: string; children: ComponentChildren }) {
  return <div class="card panelbox"><h1>{title}</h1>{children}<ScreenNote /></div>
}

/** The message line, on screens that don't have the editor's. */
function ScreenNote() {
  const { text, bad, handed } = note.value ?? {}
  return (
    <p role="status" class={bad ? 'warn' : ''}>{text}{handed && <> <button class="link"
      onClick={handed.again}>Download again</button></>}</p>
  )
}

function Safe() {
  const cuts = cutCount.value
  return <>{cuts ? `Your ${count(cuts, 'cut')} ${cuts === 1 ? 'is' : 'are'} safe.` : ''}</>
}

function Home() {
  return (
    <div class="card">
      <div class="drop">
        <div>
          <h1>Cut a clip out of a long recording</h1>
          <p class="dim">Your files stay on this computer. Nothing is uploaded.</p>
        </div>
        <button class="btn main big" onClick={() => chooseFile('video')}>Open a recording</button>
        <button class="link" onClick={() => chooseFile('zip')}>Import a project zip</button>
        <p class="dim">or drop a video or a project zip here</p>
      </div>
      <ScreenNote />
      {storageProblem.value && (
        <p class="hint bad">Your work can't be kept in this browser: {storageProblem.value}. You can
          still edit, and export the zip before you close the page.</p>
      )}
      {projects.value.length > 0 && (
        <>
          <h2 class="yours">Your projects</h2>
          <ul class="list">
            {projects.value.map((one) => (
              <li key={one.id} class="row">
                <button onClick={() => openProject(one.id)}>
                  <b class="grow ell">{one.name}</b>
                  <span class="dim small">{one.damaged ? "Can't be opened"
                    : count(one.cuts, 'cut')}{changed(one.updatedAt)}</span>
                </button>
                <button class="ico" title="Delete this project" aria-label={`Delete ${one.name}`}
                  onClick={() => { dialog.value = { kind: 'delete', project: one } }}>
                  <Icon name="remove" /></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function changed(at: string): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const midnight = new Date().setHours(0, 0, 0, 0)
  if (date.getTime() >= midnight)
    return `, changed today at ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  if (date.getTime() >= midnight - 86_400_000) return ', changed yesterday'
  return `, changed ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
}

/** Only after a moment, so that quick files don't flash by. */
function Opening({ name, size }: { name: string; size: number }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 300)
    return () => clearTimeout(timer)
  }, [])
  if (!slow) return null
  return (
    <Card title={`Opening ${name}`}>
      <progress aria-label="Opening" />
      <p class="dim">Reading {sizeText(size)} from your disk. Long recordings can take a few seconds.</p>
      <div><button class="btn" onClick={goHome}>Cancel</button></div>
    </Card>
  )
}

/** What to say, and the ffmpeg settings that would really help, if any would. */
const REASONS: Record<Reason, { title: string; text: string; settings?: string; more?: string }> = {
  empty: { title: 'This file is empty',
    text: 'There is nothing in it. It may not have finished copying. Copy it again, or choose another file.' },
  damaged: { title: 'This file is damaged or cut off',
    text: 'The recording may have been stopped too early, or not copied completely. If you have the original, copy it again.' },
  'not-a-video': { title: 'No video found in this file',
    text: 'The browser could not find a picture it knows in it. Choose a recording, such as an MKV or MP4 file, or a project zip.' },
  'picture-format': { title: "This browser can't play this file",
    text: 'It stores the picture in a way this browser does not know. To use it, convert it to H.264. In a terminal, run:',
    settings: '-c:v libx264 -crf 18 -c:a aac',
    more: "iPhones record HEVC by default, which many browsers can't play. For the next videos, choose Settings > Camera > Formats > Most Compatible on the iPhone." },
  player: { title: "This browser can't play this file",
    text: 'Make a copy it can play. In a terminal, run:', settings: '-c copy' },
}

function CantPlay({ name, reason, keep = false }: { name: string; reason: Reason; keep?: boolean }) {
  const { title, text, settings, more } = REASONS[reason]
  // A name with other characters could mean something else in a terminal.
  const simple = /^\w[\w. ()-]*$/.test(name) ? name : 'in.mkv'
  const command = `ffmpeg -i "${simple}" ${settings} out.mp4`
  const copy = () => navigator.clipboard.writeText(command).then(() => say('Command copied.'),
    () => say('Select the command and press Ctrl+C.', { bad: true }))
  return (
    <Card title={title}>
      <p class="dim">{name}</p>
      <p>{text} {project.value && <Safe />}</p>
      {settings && <div class="cmd">{command}</div>}
      {more && <p class="dim">{more}</p>}
      <div class="row">
        {settings && <button class="btn main" onClick={copy}>Copy command</button>}
        <Another keep={keep} main={!settings} />
      </div>
    </Card>
  )
}
