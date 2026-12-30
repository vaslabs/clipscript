/** The frame of a crop on the picture, and its settings beside it. */
import { useSignalEffect } from '@preact/signals'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  type Box, cropBox, cropsDiffer, type Grip, isWhole, type ShapeName, SHAPES, type Shares, SMALLEST_CROP,
} from '../model/picture.ts'
import type { Effect } from '../model/project.ts'
import { limitProblem, type NumberField, readValue, shownValue } from '../model/steps.ts'
import { effectTrouble } from '../script/generate.ts'
import {
  alike, type Crop, cropOthers, done, dragCrop, framed, framedId, type Hold, inRecording, keepWhole, nudge, setShape, shapeNow, typePart,
} from './cropping.ts'
import { Choice, Line } from './Fields.tsx'
import { view } from './finished.ts'
import { chosenPlace, remove } from './panel.ts'
import { clip, leaveCut, project, readOnly } from './studio.ts'
import { pause, showClip, togglePlay } from './views.ts'

const GRIPS: Grip[] = ([-1, 0, 1] as const).flatMap((down) =>
  ([-1, 0, 1] as const).flatMap((across) => across || down ? [{ across, down }] : []))
const CORNER: Grip = { across: 1, down: 1 }
/** In pixels of the page, because a click is never perfectly still. */
const STARTS_AT = 4
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}
const share = (part: number, whole: number) => `${part / whole * 100}%`

/** Over the picture that is cropped, whichever view shows it. */
export function CropFrame() {
  const area = useRef<HTMLDivElement>(null)
  const giveUp = useRef(() => {})
  // Such as with P, or if the crop goes away.
  useSignalEffect(() => {
    void [view.value, framedId.value]
    giveUp.current()
  })
  const now = framed.value
  if (!now) return null
  const { crop, place, size } = now
  const box = cropBox(crop, size)
  const whole = isWhole(crop)

  const hold = (event: PointerEvent, held: Hold) => {
    event.stopPropagation()
    if (event.button !== 0) return
    // The keys go on belonging to the picture.
    event.preventDefault()
    leaveCut()
    const room = area.current!.getBoundingClientRect()
    const scale = size.width / room.width
    // The whole picture can't be moved, so a drag on it draws the frame.
    const start = held === 'all' && whole
      ? { x: (event.clientX - room.x) * scale, y: (event.clientY - room.y) * scale } : held
    let drag: ReturnType<typeof dragCrop> | null = null
    const over = new AbortController()
    const { signal } = over
    const stop = () => { over.abort(); giveUp.current = () => {}; drag?.cancel() }
    giveUp.current = stop
    addEventListener('pointermove', (at) => {
      const [x, y] = [at.clientX - event.clientX, at.clientY - event.clientY]
      if (!drag) {
        if (Math.hypot(x, y) < STARTS_AT) return
        pause()
        drag = dragCrop(now, start)
      }
      drag.move(x * scale, y * scale)
    }, { signal })
    addEventListener('pointercancel', stop, { signal })
    addEventListener('keydown', (key) => {
      if (key.key !== 'Escape' || !drag) return
      key.stopPropagation()
      stop()
    }, { signal, capture: true })
    addEventListener('pointerup', () => {
      over.abort()
      giveUp.current = () => {}
      if (drag) drag.end()
      // As a click on the picture without a frame.
      else if (held === 'all') togglePlay()
    }, { signal })
  }
  const onKey = (event: KeyboardEvent, held: Grip | 'all') => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    const arrow = ARROWS[event.key]
    if (arrow) nudge(now, held, ...arrow, event.shiftKey)
    else if (event.key === 'Enter') done(now)
    else if (event.key === 'Delete' && !event.repeat) remove(place, crop)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const at = { left: share(box.x, size.width), top: share(box.y, size.height),
    width: share(box.width, size.width), height: share(box.height, size.height) }
  return (
    <div ref={area} class="cropping" data-testid="crop"
      style={{ '--across': size.width / size.height }}>
      <div class="shade"><i style={at} /></div>
      <div class={`part ${whole ? 'all' : ''}`} style={at} role="application" tabIndex={0}
        aria-label={`Part to keep, ${partText(box)}. Arrow keys move it, with Shift further`}
        onPointerDown={(event) => hold(event, 'all')} onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => onKey(event, 'all')}>
        {GRIPS.map((grip) => {
          const { across, down } = grip
          // One of them is enough for the keyboard.
          const keys = grip.across === CORNER.across && grip.down === CORNER.down && {
            role: 'application' as const, tabIndex: 0, onKeyDown: (event: KeyboardEvent) => onKey(event, grip),
            'aria-label': `Size of the part, ${box.width} by ${box.height} pixels. Arrow keys change it, with Shift further`,
          }
          return <span key={`${across} ${down}`} class={`grip x${across} y${down}`} data-grip={`${across} ${down}`}
            onPointerDown={(event) => hold(event, grip)} {...keys} />
        })}
      </div>
    </div>
  )
}

const partText = ({ x, y, width, height }: Box) => `${width} by ${height} pixels, ${x} from the left and ${y} from the top`

const NAMES: Partial<Record<ShapeName, string>> = { free: 'Free', original: 'Original' }
const KEYS: [keyof Shares, string][] = [['left', 'Left'], ['top', 'Top'], ['width', 'Width'], ['height', 'Height']]

export function CropFields({ effect }: { effect: Effect }) {
  const crop = effect as Crop
  const now = framed.value
  const trouble = effectTrouble(project.value!, chosenPlace(), crop.id)
  const box = now && cropBox(crop, now.size)
  return (
    <>
      {now && (
        <Line id={`${crop.id}-shape`} label="Shape">
          <Choice label="Shape" look="shapes" value={shapeNow(now)} choose={(shape) => setShape(now, shape as ShapeName)}
            options={SHAPES.map((value) => ({ value, label: NAMES[value] ?? value }))} />
        </Line>
      )}
      <Line id={`${crop.id}-part`} label="Part" problem={trouble}>
        <div class="quarters">
          {KEYS.map(([key, label]) => <PartBox key={key} crop={crop} of={key} label={label} />)}
        </div>
      </Line>
      {now && box && (
        <div class="row">
          <b class="num" data-testid="crop-size">{box.width}×{box.height}</b>
          <button class="link small" disabled={isWhole(crop)} onClick={() => keepWhole(now)}>Whole picture</button>
          <span class="grow" />
          <button class="btn" title="Close this (Enter on the frame)" onClick={() => done(now)}>Done</button>
        </div>
      )}
      {now && view.value === 'recording' && !inRecording.value && (
        <p class="small dim">Other effects come first, so its frame is only in the finished clip.{' '}
          <button class="link" onClick={() => showClip(true)}>Show it</button></p>
      )}
    </>
  )
}

function PartBox({ crop, of: key, label }: { crop: Crop; of: keyof Shares; label: string }) {
  const box = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const side = framed.value?.size[key === 'left' || key === 'width' ? 'width' : 'height'] ?? Infinity
  // To a tenth of a percent, as it is shown.
  const least = Math.min(1, Math.ceil(SMALLEST_CROP / side * 1000) / 1000)
  const place = key === 'left' || key === 'top'
  const field: NumberField = { kind: 'number', key, label, min: place ? 0 : least, step: 0.01, as: 'percent',
    max: place ? Number((1 - least).toFixed(3)) : 1 }
  const shown = shownValue(field, crop[key])
  const reset = () => { box.current!.value = shown; setProblem(null) }
  useLayoutEffect(reset, [shown])
  const id = `${crop.id}-${key}`
  return (
    <label>
      <span class="small dim">{label}</span>
      <input ref={box} class="field num" disabled={readOnly.value} autocomplete="off" aria-label={label}
        {...(problem && { 'aria-invalid': true, 'aria-describedby': id })}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => { if (event.key === 'Escape') reset() }}
        onBlur={() => {
          const typed = box.current!.value
          if (typed === shown) return setProblem(null)
          const value = readValue(field, typed)
          const wrong = value === null ? `Type a number, such as ${shown}.`
            : limitProblem(field, value) ?? (framed.value && typePart(framed.value, key, value))
          setProblem(wrong)
          // A shape or the edge may have allowed less.
          if (!wrong) box.current!.value = shownValue(field, (framed.value?.crop ?? crop)[key])
        }} />
      {problem && <span id={id} class="wrong" role="alert">{problem}</span>}
    </label>
  )
}

/** From the message about a change to where it can be seen: the clip as it will be, without the frame. */
export function seeInClip(): void {
  if (framed.value && inRecording.value) done(framed.value)
  showClip(true)
}

/** Only if crops made cuts of different shapes. */
export function OtherShapes() {
  const differ = cropsDiffer(clip.value!, project.value!.media)
  const hint = useRef<HTMLParagraphElement>(null)
  // It appears below the settings that caused it.
  useLayoutEffect(() => { if (differ && framedId.value) hint.current!.scrollIntoView({ block: 'nearest' }) }, [differ])
  if (!differ) return null
  return (
    <p ref={hint} class="hint small">The first cut sets the shape of the clip. Cuts of another shape get black bars.
      {alike.value && <> <button class="link" onClick={cropOthers}>Crop all cuts the same</button></>}</p>
  )
}
