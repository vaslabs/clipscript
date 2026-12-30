import { computed, useSignalEffect } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { formatTime } from '../model/time.ts'
import { addText } from './panel.ts'
import { Icon } from './icons.tsx'
import { audible, duration, pause, playing, seek, shape, step, still, time, togglePlay, video } from './player.ts'
import {
  clip, endCut, forgetMark, inClip, mark, note, readOnly, recording, say, startCut, undo,
} from './studio.ts'
import { center } from './Timeline.tsx'
import { fullTime, typedTime } from './words.ts'

export function Recording() {
  const place = useRef<HTMLDivElement>(null)
  useEffect(() => { place.current!.append(video, still) }, [])
  return (
    <section class="stage" aria-label="Recording">
      <div class="shead"><Facts /></div>
      <div class="pic" ref={place} onClick={togglePlay} />
      <Message />
      <div class="bar">
        <div class="row plays">
          <button class="ico" title="Back one frame (←)" aria-label="Back one frame"
            onClick={() => step(-1)}><Icon name="prev" /></button>
          <PlayButton />
          <button class="ico" title="Forward one frame (→)" aria-label="Forward one frame"
            onClick={() => step(1)}><Icon name="next" /></button>
        </div>
        <Clocks />
        {!readOnly.value && <MarkButtons />}
      </div>
    </section>
  )
}

function Facts() {
  const { width, height, rate: [frames, second] } = shape.value ?? { width: 0, height: 0, rate: [1, 1] }
  return (
    <span class="small dim ell">
      {recording.value?.name}, {width}×{height}, {Number((frames / second).toFixed(2))} fps
      {!audible.value && <span class="warn">. This browser can't play its sound, but the script
        keeps it</span>}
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
  return (
    <div class="row marks">
      <button class={`btn ${marking ? 'on' : ''}`} title="Start a cut at this moment"
        onClick={startCut}>{marking ? 'Move start' : 'Start cut'} <kbd>I</kbd></button>
      <button class={`btn ${marking ? 'main' : ''}`} title="End the cut here and add it"
        onClick={endCut}>End cut <kbd>O</kbd></button>
      <button class="btn" title="Add text at this moment" onClick={addText}>Text <kbd>T</kbd></button>
    </div>
  )
}

/** Both clocks follow the signals directly, so that playing redraws nothing else. */
function Clocks() {
  const now = useRef<HTMLInputElement>(null)
  const other = useRef<HTMLElement>(null)
  const before = useRef('')
  const show = () => { now.current!.value = fullTime(time.value) }
  useSignalEffect(() => {
    if (document.activeElement !== now.current) show()
    else void time.value
    const at = inClip(time.value)
    other.current!.textContent = at === null ? 'not in a cut' : fullTime(at)
    other.current!.className = at === null ? 'dim none' : 'clipc'
  })
  const go = () => {
    const typed = now.current!.value
    if (typed !== before.current) {
      const to = typedTime(typed)
      if (to === null) say('Type a time like 31:09 or 31:09.5.', { bad: true })
      else {
        if (to > duration.value)
          say(`The recording is ${formatTime(duration.value)} long.`, { bad: true })
        pause()
        seek(to)
        center()
      }
    }
    show()
  }
  return (
    <div class="clocks">
      <label class="clock">
        <span>Recording</span>
        <input ref={now} class="field" autocomplete="off" spellcheck={false}
          onKeyDown={(event) => {
            // The page's own handler then leaves the field.
            if (event.key === 'Escape') event.currentTarget.value = before.current
          }}
          title="Type a time, like 31:09 or 3109" aria-label="Recording time. Type to jump"
          onFocus={(event) => {
            pause()
            before.current = event.currentTarget.value
            event.currentTarget.select()
          }} onBlur={go} />
      </label>
      <div class="clock"><span>In the clip</span><b ref={other} data-testid="finished" /></div>
    </div>
  )
}

const beforeStart = computed(() => mark.value !== null && time.value < mark.value)

function Message() {
  const start = mark.value
  const now = note.value
  return (
    <div class="say" role="status">
      {now ? (
        <>
          <span class={now.bad ? 'warn' : ''}>{now.text}</span>
          {now.undo && <button class="link" onClick={undo}>Undo</button>}
        </>
      ) : start !== null ? (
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
