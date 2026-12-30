import { signal, useSignalEffect } from '@preact/signals'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Part, Range } from '../model/project.ts'
import { formatTime } from '../model/time.ts'
import { ClipTimeline } from './ClipTimeline.tsx'
import { EffectBar, type Held, timedEffect } from './EffectBar.tsx'
import { view as shows } from './finished.ts'
import { duration, endHere, playing, seek, time } from './player.ts'
import { clip, dragEdge, mark, pick, picks, readOnly, selected } from './studio.ts'
import { pause } from './views.ts'

const LENGTHS = [5, 10, 30, 60, 300, 900]
const ROWS = 3
const lengthName = (s: number) => s < 60 ? `${s} s` : `${Math.round(s / 60)} min`
export const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/** What the close-up shows. */
const view = signal({ start: 0, length: 30 })

function showFrom(start: number, length = view.value.length): void {
  const next = { start: clamp(start, 0, Math.max(0, duration.value - length)), length }
  if (next.start !== view.value.start || length !== view.value.length) view.value = next
}

export function center(): void { showFrom(time.value - view.value.length / 2) }

/** If a cut isn't all in view, shows it in the middle, with less detail if it needs that. */
function reveal(part: Part): void {
  const { start, length } = view.peek()
  if (part.start >= start && part.end <= start + length) return
  const room = (part.end - part.start) * 1.5
  const next = Math.max(length, LENGTHS.find((one) => one >= room) ?? room)
  showFrom((part.start + part.end - next) / 2, next)
}

/** Shows more or less time, and keeps the playhead where it is on the screen. */
function zoom(by: number): void {
  const { start, length } = view.value
  const next = by > 0 ? LENGTHS.find((one) => one > length) : LENGTHS.findLast((one) => one < length)
  if (!next) return
  const share = clamp((time.value - start) / length, 0, 1)
  showFrom(time.value - next * share, next)
}

/** Calls back with where the pointer is along an element, from 0 to 1, until it is let go. */
export function follow(event: PointerEvent, along: HTMLElement, move: (share: number) => void): void {
  if (event.button !== 0) return
  event.preventDefault()
  const box = along.getBoundingClientRect()
  const report = (at: PointerEvent) => move(clamp((at.clientX - box.left) / box.width, 0, 1))
  listen(report)
  report(event)
}

/** Follows the pointer until it is let go, also outside the timeline. */
export function listen(report: (at: PointerEvent) => void, end = () => {}): void {
  const over = new AbortController()
  const stop = () => { over.abort(); end() }
  addEventListener('pointermove', report, { signal: over.signal })
  addEventListener('pointerup', stop, { signal: over.signal })
  addEventListener('pointercancel', stop, { signal: over.signal })
}

const onWheel = (event: WheelEvent) => {
  event.preventDefault()
  // All of the finished clip is always in view.
  if (shows.value === 'clip') return
  if (event.ctrlKey) zoom(event.deltaY > 0 ? 1 : -1)
  else showFrom(view.value.start + (event.deltaY + event.deltaX) / 1000 * view.value.length)
}

export function Timeline() {
  const inClip = shows.value === 'clip'
  useEffect(() => { if (!inClip) center() }, [inClip])
  // The close-up turns the page when the playhead leaves it.
  useSignalEffect(() => {
    const now = time.value
    const { start, length } = view.peek()
    if (now < start || now > start + length)
      showFrom(now - length * (playing.peek() ? 0.05 : 0.5))
  })
  // Only when another cut is chosen: a drag must not move the timeline under the pointer.
  useSignalEffect(() => {
    void picks.value
    const id = selected.value
    const part = clip.peek()?.parts.find((one) => one.id === id)
    if (part) reveal(part)
  })
  const lanes = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = lanes.current!
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])
  return (
    <section class="tracks" aria-label="Timeline" ref={lanes}
      onPointerDownCapture={() => {
        // What was typed in a time box counts first, for the cut and the moment it was about.
        const typing = document.activeElement
        if (typing instanceof HTMLInputElement) typing.blur()
      }}>
      {inClip ? <ClipTimeline /> : <RecordingTimeline />}
    </section>
  )
}

function RecordingTimeline() {
  return (
    <>
      <div class="g">Whole recording</div>
      <Overview />
      <div class="g">
        <button class="ico s zoom" title="Show more time (Ctrl+wheel)" aria-label="Show more time"
          onClick={() => zoom(1)}>−</button>
        <span class="num zoomed">{lengthName(view.value.length)}</span>
        <button class="ico s zoom" title="Show less time (Ctrl+wheel)" aria-label="Show less time"
          onClick={() => zoom(-1)}>+</button>
      </div>
      <Ruler />
      <div class="g">Cuts</div>
      <CloseUp />
    </>
  )
}

function Overview() {
  const lane = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const whole = duration.value || 1
  useSignalEffect(() => {
    head.current!.style.left = `${time.value / (duration.value || 1) * 100}%`
    if (playing.value) return
    lane.current!.setAttribute('aria-valuenow', String(Math.round(time.value)))
    lane.current!.setAttribute('aria-valuetext', formatTime(time.value))
  })
  const { start, length } = view.value
  return (
    <div class="lane ov" ref={lane} role="slider" tabIndex={0} aria-label="Whole recording"
      aria-valuemin={0} aria-valuemax={Math.round(whole)}
      onKeyDown={(event) => {
        const to = { Home: 0, End: whole, PageUp: time.value + whole / 10,
          PageDown: time.value - whole / 10 }[event.key]
        if (to === undefined || event.ctrlKey || event.altKey) return
        event.preventDefault()
        pause()
        seek(to)
        center()
      }}
      onPointerDown={(event) => {
        pause()
        follow(event, lane.current!, (share) => { seek(share * whole); center() })
      }}>
      {clip.value!.parts.map((part) => (
        <i key={part.id} class={part.id === selected.value ? 'sel' : ''}
          style={{ left: `${part.start / whole * 100}%`,
            width: `${(part.end - part.start) / whole * 100}%` }} />
      ))}
      <div class="win" style={{ left: `min(${start / whole * 100}%, 100% - 14px)`,
        width: `${Math.min(1, length / whole) * 100}%` }} />
      <div class="head" ref={head} />
    </div>
  )
}

/** Seeks with the pointer, from anywhere in the close-up. */
function scrub(event: PointerEvent, lane: HTMLElement): void {
  pause()
  follow(event, lane, (share) => seek(view.value.start + share * view.value.length))
}

function Playhead() {
  const head = useRef<HTMLDivElement>(null)
  useSignalEffect(() => {
    const share = (time.value - view.value.start) / view.value.length
    head.current!.style.left = `${share * 100}%`
    head.current!.hidden = share < 0 || share > 1
  })
  return <div class="head" ref={head} />
}

/** Times along a ruler, at most a dozen. */
export function Marks({ start, length, end }: { start: number; length: number; end: number }) {
  const step = [0.5, 1, 2, 5, 10, 60, 120].find((one) => length / one <= 12) ?? 300
  const labels: number[] = []
  for (let i = Math.ceil(start / step); i * step <= end && i * step < start + length - step * 0.3; i++)
    labels.push(i * step)
  return (
    <>
      {labels.map((at) => (
        <span key={at} style={{ left: `${(at - start) / length * 100}%` }}>{formatTime(at)}</span>
      ))}
    </>
  )
}

function Ruler() {
  const lane = useRef<HTMLDivElement>(null)
  const { start, length } = view.value
  return (
    <div class="lane ruler" ref={lane} onPointerDown={(event) => scrub(event, lane.current!)}>
      <Marks start={start} length={length} end={Math.min(start + length, duration.value)} />
      <Playhead />
    </div>
  )
}

/** The row for each cut, so that cuts of the same moment lie under each other. */
function rows(parts: readonly Part[]): number[] {
  const taken: Part[][] = []
  return parts.map((part) => {
    const free = taken.findIndex((row) =>
      row.every((one) => one.end <= part.start || one.start >= part.end))
    const row = free < 0 ? taken.length : free
    ;(taken[row] ??= []).push(part)
    return row
  })
}

/** Below these widths in pixels, a block has no room for handles or for its number. */
const HANDLES_FROM = 30
const NUMBER_FROM = 18

function CloseUp() {
  const lane = useRef<HTMLDivElement>(null)
  const [laneWidth, setLaneWidth] = useState(0)
  useLayoutEffect(() => {
    const watcher = new ResizeObserver(() => setLaneWidth(lane.current?.clientWidth ?? 0))
    setLaneWidth(lane.current!.clientWidth)
    watcher.observe(lane.current!)
    return () => watcher.disconnect()
  }, [])
  const { start, length } = view.value
  const { parts } = clip.value!
  const places = rows(parts)
  const height = 100 / clamp(Math.max(0, ...places) + 1, 2, ROWS)
  const left = (at: number) => `${(at - start) / length * 100}%`

  const timed = timedEffect()
  const index = parts.findIndex((one) => one.id === timed?.place.partId)
  const row = (places[index] ?? 0) % ROWS
  /** Each end goes to a frame, and that frame is shown. */
  const moved = (held: Held, by: number, range: Range): Range => {
    const { start: first, end: last } = parts[index]!
    if (held === 'end') {
      seek(clamp(range.end + by * length, range.start, last))
      return { ...range, end: Math.min(last, endHere()) }
    }
    const longest = held === 'all' ? last - (range.end - range.start) : range.end
    seek(clamp(range.start + by * length, first, longest))
    return { start: Math.max(first, time.value),
      end: held === 'all' ? time.value + range.end - range.start : range.end }
  }

  const trim = (event: PointerEvent, id: string, edge: 'start' | 'end') => {
    event.stopPropagation()
    if (event.button !== 0) return
    event.preventDefault()
    pause()
    const from = parts.find((one) => one.id === id)![edge]
    const perPixel = length / lane.current!.getBoundingClientRect().width
    const drag = dragEdge(id, edge)
    // The edge moves as far as the pointer does, so a click alone changes nothing.
    listen((at) => {
      const by = (at.clientX - event.clientX) * perPixel
      seek(from + by)
      drag.move(by === 0 ? from : edge === 'end' ? endHere() : time.value)
    }, drag.end)
  }

  return (
    <div class="lane" ref={lane} data-testid="close-up"
      onPointerDown={(event) => scrub(event, lane.current!)}>
      {parts.map((part, i) => {
        if (part.end < start || part.start > start + length) return null
        const chosen = part.id === selected.value
        const share = (part.end - part.start) / length
        const width = share * laneWidth
        return (
          <button key={part.id} class={`blk ${chosen ? 'sel' : ''}`} tabIndex={-1}
            aria-label={`Cut ${i + 1}`} title={`${formatTime(part.start)} – ${formatTime(part.end)}`}
            style={{ left: left(part.start), width: `max(3px, ${share * 100}%)`,
              top: `calc(${places[i]! % ROWS * height}% + 1px)`, height: `calc(${height}% - 2px)` }}
            onPointerDown={(event) => {
              // The chosen cut lets the pointer through to the playhead.
              if (chosen) return
              event.stopPropagation()
              pick(part.id)
            }}>
            {width >= NUMBER_FROM && i + 1}
            {chosen && !readOnly.value && width >= HANDLES_FROM && (
              <>
                <i class="hd a" onPointerDown={(event) => trim(event, part.id, 'start')} />
                <i class="hd b" onPointerDown={(event) => trim(event, part.id, 'end')} />
              </>
            )}
          </button>
        )
      })}
      {timed && index >= 0 && timed.range.end > start && timed.range.start < start + length && (
        <EffectBar from={(timed.range.start - start) / length} to={(timed.range.end - start) / length}
          bottom={`calc(${100 - (row + 1) * height}% + 1px)`} at={moved} />
      )}
      {mark.value !== null && <Stripe from={mark.value} />}
      <Playhead />
    </div>
  )
}

/** The cut in progress, from its start to the playhead. */
function Stripe({ from }: { from: number }) {
  const stripe = useRef<HTMLDivElement>(null)
  useSignalEffect(() => {
    const { start, length } = view.value
    const begin = Math.max(from, start)
    stripe.current!.style.left = `${(begin - start) / length * 100}%`
    stripe.current!.style.width = `${Math.max(0, time.value - begin) / length * 100}%`
  })
  return <div class="blk mk" ref={stripe} />
}
