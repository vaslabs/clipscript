/** The picture of the finished clip. Texts on it can be dragged to one of nine places. */
import { computed, useSignalEffect } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Effect, Id, Position } from '../model/project.ts'
import type { Box } from '../render/plan.ts'
import { CropFrame } from './Crop.tsx'
import { framed } from './cropping.ts'
import { GRID } from './Fields.tsx'
import { canvas, frame, plan, view } from './finished.ts'
import { framesOf } from './moments.ts'
import { chosenPlace, dragSide, effectsIn, focusRow, openEffect, openIn, set, tab, typeInto } from './panel.ts'
import { clip, leaveCut, project, readOnly, say, warningDone } from './studio.ts'
import { pause, textAt, textsNow, togglePlay } from './views.ts'

/** Where the picture is inside the room for it, in pixels of the page. */
function pictureBox(): Box {
  const room = canvas.getBoundingClientRect()
  const { width, height } = plan.value!
  const scale = Math.min(room.width / width, room.height / height)
  const [w, h] = [width * scale, height * scale]
  return { x: room.x + (room.width - w) / 2, y: room.y + (room.height - h) / 2, width: w, height: h }
}

const shareOf = ({ clientX, clientY }: MouseEvent, { x, y, width, height }: Box) =>
  ({ x: (clientX - x) / width, y: (clientY - y) / height })

/** Only over the cut that it crops. */
const cropHere = computed(() => {
  if (view.value !== 'clip' || !framed.value || !plan.value) return false
  const { partId } = framed.value.place
  return !partId || clip.value!.parts[plan.value.frameAt(Math.min(frame.value, plan.value.frameCount - 1)).part]?.id === partId
})

/** Small texts are hard to hit, so a little around them counts too. */
const AROUND = 0.015

function textUnder(event: MouseEvent) {
  if (readOnly.value || !plan.value) return undefined
  const { x, y } = shareOf(event, pictureBox())
  return textsNow().findLast(({ box }) => x >= box.x - AROUND && x <= box.x + box.width + AROUND
    && y >= box.y - AROUND && y <= box.y + box.height + AROUND)
}

/** The open zoom, if this frame shows it. */
function zoomHere(): Extract<Effect, { type: 'zoom' }> | undefined {
  if (readOnly.value || !plan.value || tab.value === 'notes') return undefined
  const place = chosenPlace()
  const one = effectsIn(clip.value!, place).find(({ id }) => id === openEffect.value)
  if (one?.type !== 'zoom' || one.amount <= 1) return undefined
  const frames = framesOf(plan.value, clip.value!, project.value!.media, place, one.id)
  return frames && frame.value >= frames[0] && frame.value <= frames[1] ? one : undefined
}

/** Where a zoom goes after its picture was dragged this far, as shares: like moving a photo. */
function sideAfter({ amount, position }: { amount: number; position: Position }, x: number, y: number): Position {
  // The picture moves this much from one side to the next. A big one shouldn't need a long way.
  const one = Math.min(0.3, Math.max(0.1, (amount - 1) / 2))
  const at = GRID.indexOf(position)
  const to = (from: number, by: number) => Math.min(2, Math.max(0, Math.round(from - by / one)))
  return GRID[to(Math.floor(at / 3), y) * 3 + to(at % 3, x)]!
}

const third = (share: number) => Math.min(2, Math.max(0, Math.floor(share * 3)))
/** In pixels, because a click is never perfectly still. */
const STARTS_AT = 4

/** `to` is the place under the pointer, and `box` where the text lands there, as shares of the picture. */
type Drag = { room: Box; box: Box; to: number }

export function ClipPicture() {
  const place = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  /** The click that follows a drag isn't one on the picture. */
  const handled = useRef(false)
  const giveUp = useRef(() => {})
  useEffect(() => { place.current!.prepend(canvas) }, [])
  // Such as with P.
  useSignalEffect(() => { if (view.value !== 'clip') giveUp.current() })

  const down = (event: PointerEvent) => {
    leaveCut()
    handled.current = false
    const text = event.button === 0 ? textUnder(event) : undefined
    if (!text) return dragZoom(event)
    handled.current = true
    const room = pictureBox()
    let now: Drag | null = null
    const over = new AbortController()
    const { signal } = over
    const stop = () => { over.abort(); setDrag(null) }
    giveUp.current = stop
    addEventListener('pointermove', (at) => {
      if (!now && Math.hypot(at.clientX - event.clientX, at.clientY - event.clientY) < STARTS_AT) return
      if (!now) pause()
      const { x, y } = shareOf(at, room)
      const to = third(y) * 3 + third(x)
      if (now?.to === to) return
      now = { room, to, box: textAt(text.id, GRID[to]!) ?? text.box }
      setDrag(now)
    }, { signal })
    addEventListener('pointercancel', stop, { signal })
    addEventListener('keydown', (key) => {
      if (key.key !== 'Escape') return
      key.stopPropagation()
      stop()
    }, { signal, capture: true })
    addEventListener('pointerup', () => {
      stop()
      pause()
      drop(text.id, now && GRID[now.to]!)
    }, { signal })
  }
  const dragZoom = (event: PointerEvent) => {
    const zoom = event.button === 0 ? zoomHere() : undefined
    if (!zoom) return
    const room = pictureBox()
    let side: ReturnType<typeof dragSide> | null = null
    const over = new AbortController()
    const { signal } = over
    const stop = () => { over.abort(); side?.cancel() }
    giveUp.current = stop
    addEventListener('pointermove', (at) => {
      const [x, y] = [at.clientX - event.clientX, at.clientY - event.clientY]
      if (!side) {
        if (Math.hypot(x, y) < STARTS_AT) return
        pause()
        handled.current = true
        side = dragSide(chosenPlace(), zoom.id)
      }
      side.move(sideAfter(zoom, x / room.width, y / room.height))
    }, { signal })
    addEventListener('pointercancel', stop, { signal })
    addEventListener('keydown', (key) => {
      if (key.key !== 'Escape' || !side) return
      key.stopPropagation()
      stop()
    }, { signal, capture: true })
    addEventListener('pointerup', () => { over.abort(); side?.end() }, { signal })
  }
  return (
    <div class="pic" ref={place} hidden={view.value !== 'clip'} onPointerDown={down}
      onPointerMove={(event) => {
        if (!event.buttons) canvas.style.cursor = textUnder(event) || zoomHere() ? 'grab' : ''
      }}
      onClick={() => { if (!handled.current) togglePlay() }}
      onDblClick={(event) => {
        const text = textUnder(event)
        if (!text) return
        focusRow.value = null
        typeInto.value = text.id
      }}>
      {cropHere.value && <CropFrame />}
      {drag && <Targets {...drag} within={place.current!.getBoundingClientRect()} />}
    </div>
  )
}

/** Opens the text, and moves it if it was dragged. */
function drop(id: Id, to: Position | null): void {
  warningDone()
  const place = openIn(id)
  if (!place) return
  // Delete is then about the text.
  focusRow.value = id
  const text = effectsIn(clip.value!, place).find((one) => one.id === id)
  if (!to || text?.type === 'text' && text.position === to) return
  const problem = set(place, id, 'position', to)
  say(problem ?? `Text moved to the ${to.replace('-', ' ')}.`, problem ? { bad: true } : { undo: true })
}

const inPixels = ({ x, y, width, height }: Box) =>
  ({ left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` })

function Targets({ room, box, to, within }: Drag & { within: DOMRect }) {
  return (
    <div class="targets" data-testid="targets"
      style={inPixels({ ...room, x: room.x - within.x, y: room.y - within.y })}>
      {GRID.map((one, i) => <i key={one} class={i === to ? 'on' : ''} />)}
      <b style={inPixels({ x: box.x * room.width, y: box.y * room.height,
        width: box.width * room.width, height: box.height * room.height })} />
    </div>
  )
}
