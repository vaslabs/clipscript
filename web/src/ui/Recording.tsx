import { computed, useSignalEffect } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { formatTime } from '../model/time.ts'
import { ClipPicture } from './ClipPicture.tsx'
import { CropFrame, seeInClip } from './Crop.tsx'
import { inRecording as cropsRecording } from './cropping.ts'
import * as finished from './finished.ts'
import { rateOf } from './moments.ts'
import { whatIsWrong } from './kept.ts'
import { addText, showSpot, spotsOf } from './panel.ts'
import { Icon } from './icons.tsx'
import { audible, duration, hdr, seek, shape, still, time, video } from './player.ts'
import {
  chooseAnother, clip, endCut, forgetMark, inClip, leaveCut, mark, note, project, quiet, readOnly, recording, say, startCut, undo,
} from './studio.ts'
import { center } from './Timeline.tsx'
import {
  absent, canTryAgain, pause, playing, showClip, showRecording, step, togglePlay, trouble, tryAgain,
  unshown, unshownText,
} from './views.ts'
import { fullTime, lengthText, typedTime } from './words.ts'

const { view } = finished

/** The middle: the recording or the finished clip, with the same controls for both. */
export function Recording() {
  const place = useRef<HTMLDivElement>(null)
  useEffect(() => { place.current!.prepend(video, still) }, [])
  const inRecording = view.value === 'recording'
  return (
    <section class="stage" aria-label={inRecording ? 'Recording' : 'Finished clip'}>
      <div class="shead">
        <div class="seg" role="group" aria-label="What the picture shows">
          <button aria-pressed={inRecording} onClick={showRecording}>Recording</button>
          <button aria-pressed={!inRecording} class="clipview" onClick={() => showClip()}>
            Finished clip <kbd>P</kbd></button>
        </div>
        {inRecording ? <Facts /> : <ClipFacts />}
      </div>
      <div class="pic" ref={place} hidden={!inRecording} onClick={togglePlay}>
        {inRecording && cropsRecording.value && <CropFrame />}
      </div>
      <ClipPicture />
      <Message />
      <div class="bar">
        <div class="row plays">
          <button class="ico" title="Back one frame (←)" aria-label="Back one frame"
            onClick={() => step(-1)}><Icon name="prev" /></button>
          <PlayButton />
          <button class="ico" title="Forward one frame (→)" aria-label="Forward one frame"
            onClick={() => step(1)}><Icon name="next" /></button>
        </div>
        {inRecording ? <Clocks /> : <ClipClocks />}
        {!readOnly.value && <MarkButtons />}
      </div>
    </section>
  )
}

const rateText = (rate: number) => `${Number(rate.toFixed(2))} fps`

function ClipFacts() {
  const plan = finished.plan.value
  return (
    <span class="small dim ell">{plan && `${plan.width}×${plan.height}, ${rateText(rateOf(plan))}`}</span>
  )
}

function Facts() {
  const { width, height, rate: [frames, second] } = shape.value ?? { width: 0, height: 0, rate: [1, 1] }
  return (
    <span class="small dim ell">
      {recording.value?.name}, {width}×{height}, {rateText(frames / second)}
      {!audible.value && <span class="warn">. This browser can't play its sound, but the script
        keeps it</span>}
      {hdr.value && <span class="warn">. HDR: the finished clip's colors look stronger than here</span>}
    </span>
  )
}

function PlayButton() {
  return (
    <button class="ico play" title="Play or pause (Space)" onClick={togglePlay}
      aria-label={playing.value ? 'Pause' : 'Play'}>
      <Icon name={playing.value ? 'pause' : 'play'} />
    </button>
  )
}

function MarkButtons() {
  const marking = mark.value !== null
  const text = <button class="btn" title="Add text at this moment" onClick={addText}>Text <kbd>T</kbd></button>
  // Marking belongs to the recording.
  if (view.value === 'clip') return <div class="row marks alone">{text}</div>
  return (
    <div class="row marks">
      <button class={`btn ${marking ? 'on' : ''}`} title="Start a cut at this moment"
        onClick={startCut}>{marking ? 'Move start' : 'Start cut'} <kbd>I</kbd></button>
      <button class={`btn ${marking ? 'main' : ''}`} title="End the cut here and add it"
        onClick={endCut}>End cut <kbd>O</kbd></button>
      {text}
    </div>
  )
}

/** A clock that people can type in. It follows the time directly, so playing redraws nothing else. */
function Clock({ name, label, className = '', now, go }: {
  name: string; label: string; className?: string; now: () => number
  /** Gives the reason if it can't go there. */
  go: (to: number) => string | null
}) {
  const box = useRef<HTMLInputElement>(null)
  const before = useRef('')
  const show = () => { box.current!.value = fullTime(now()) }
  useSignalEffect(() => {
    if (document.activeElement !== box.current) show()
    else now()
  })
  const apply = () => {
    const typed = box.current!.value
    if (typed !== before.current) {
      const to = typedTime(typed)
      if (to === null) say('Type a time like 31:09 or 31:09.5.', { bad: true })
      else {
        pause()
        const problem = go(to)
        if (problem) say(problem, { bad: true })
      }
    }
    show()
  }
  return (
    <label class="clock">
      <span>{name}</span>
      <input ref={box} class={`field ${className}`} autocomplete="off" spellcheck={false}
        onKeyDown={(event) => {
          // The page's own handler then leaves the field.
          if (event.key === 'Escape') event.currentTarget.value = before.current
        }}
        title="Type a time, like 31:09 or 3109" aria-label={label}
        onFocus={(event) => {
          pause()
          before.current = event.currentTarget.value
          event.currentTarget.select()
        }} onBlur={apply} />
    </label>
  )
}

function Clocks() {
  const other = useRef<HTMLElement>(null)
  useSignalEffect(() => {
    const at = inClip(time.value)
    other.current!.textContent = at === null ? 'not in a cut' : fullTime(at)
    other.current!.className = at === null ? 'dim none' : 'clipc'
  })
  return (
    <div class="clocks">
      <Clock key="recording" name="Recording" label="Recording time. Type to jump" now={() => time.value}
        go={(to) => {
          seek(to)
          center()
          return to > duration.value ? `The recording is ${formatTime(duration.value)} long.` : null
        }} />
      <div class="clock"><span>In the clip</span><b ref={other} data-testid="finished" /></div>
    </div>
  )
}

function ClipClocks() {
  const other = useRef<HTMLElement>(null)
  useSignalEffect(() => {
    void [finished.plan.value, finished.frame.value]
    const moment = finished.moment()
    other.current!.textContent = moment ? fullTime(moment.at) : ''
  })
  return (
    <div class="clocks">
      <Clock key="clip" name="In the clip" label="Clip time. Type to jump" className="clipc"
        now={() => finished.time.value} go={(to) => {
          leaveCut()
          finished.goToTime(to)
          const length = finished.plan.value?.duration ?? Infinity
          return to > length ? `The clip is ${lengthText(length)} long.` : null
        }} />
      <div class="clock"><span>Recording</span><b ref={other} data-testid="in-recording" /></div>
    </div>
  )
}

/** True if something in the clip can't be shown until a person does something about it. */
const needsAction = computed(() => view.value === 'clip' && (trouble.value !== null
  || absent.value.length > 0 || unshownText.value !== null
  || finished.problems.value.some((one) => ['recording', 'caption', 'font'].includes(one.type))))
/** So long a message may cover that. */
const BRIEF = 3000

const beforeStart = computed(() => mark.value !== null && time.value < mark.value)

function Message() {
  const start = mark.value
  const now = note.value
  const brief = needsAction.value && now !== null && !now.bad && !now.handed
  useEffect(() => {
    if (!brief) return undefined
    const timer = setTimeout(() => { if (note.value === now) quiet() }, BRIEF)
    return () => clearTimeout(timer)
  }, [brief, now])
  return (
    <div class="say" role="status">
      {now ? (
        <>
          <span class={now.bad ? 'warn' : ''}>{now.text}</span>
          {now.see === 'recording' && <button class="link" onClick={showRecording}>Recording</button>}
          {now.see === 'clip' && <button class="link"
            onClick={seeInClip}>See it in the finished clip</button>}
          {now.handed && <button class="link" onClick={now.handed.again}>Download again</button>}
          {now.undo && now.undo === project.value && <button class="link" onClick={undo}>Undo</button>}
        </>
      ) : view.value === 'clip' ? <ClipMessage /> : start !== null ? (
        <>
          <span class="warn">Cut starts at {fullTime(start)}.</span>
          {beforeStart.value
            ? <span>You are before it. Go past it, or press <kbd>I</kbd> to move the start here.</span>
            : <span>Go to where it ends and press <kbd>O</kbd></span>}
          <button class="link" onClick={forgetMark}>Cancel</button>
        </>
      ) : !clip.value?.parts.length && !readOnly.value && (
        <span class="dim">Press <kbd>Space</kbd> to play, or type a time in the box below.</span>
      )}
    </div>
  )
}

const spot = (at: Parameters<typeof showSpot>[1] | undefined, text: string) => at && !readOnly.value
  && <button class="link" onClick={() => showSpot(clip.value!.id, at)}>{text}</button>

/** What isn't as it will be in the video, the most important first. */
function ClipMessage() {
  const { problems, skipping, skipsDenoise, slowToStart } = finished
  const has = (type: string) => problems.value.some((one) => one.type === type)
  const caption = problems.value.find((one) => one.type === 'caption')
  const gone = absent.value
  if (trouble.value) return (
    <>
      <span class="warn">{trouble.value}</span>
      {canTryAgain.value && <button class="link" onClick={tryAgain}>Try again</button>}
    </>
  )
  if (has('recording')) return (
    <>
      <span class="warn">{recording.value?.name} can't be read here, so the picture stopped.</span>
      <button class="link" onClick={chooseAnother}>Choose another file</button>
    </>
  )
  if (gone.length) return (
    <>
      <span class="warn">{whatIsWrong(gone)}</span>
      {spot(spotsOf([clip.value!], gone)[0]?.at, gone.length === 1 ? 'Show it' : 'Show the first')}
    </>
  )
  if (unshownText.value) return (
    <>
      <span class="warn">{unshownText.value}</span>
      {spot(unshown.value?.at, 'Show it')}
    </>
  )
  if (caption) return <span class="warn">A text can't be shown: {caption.message}.</span>
  if (has('font')) return <span class="warn">Texts can't be shown, because their font didn't load.</span>
  if (slowToStart.value) return <span class="dim">Getting the finished clip ready…</span>
  if (skipping.value) return <span>
    <span class="warn">Preview is skipping frames.</span> The finished video will be smooth.</span>
  if (has('sound')) return <span class="warn">
    This browser can't play all of its sound. The video will have it.</span>
  if (skipsDenoise.value) return <span>
    <span class="warn">Reduce noise isn't heard here.</span> It works when you run the script from the zip.</span>
  return null
}
