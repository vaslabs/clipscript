import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Part } from '../model/project.ts'
import { clipLengthOf, firstFrameFrom, formatTime, partLength } from '../model/time.ts'
import { Icon } from './icons.tsx'
import { type Item, Menu } from './Menu.tsx'
import { reader, shape } from './player.ts'
import {
  addNewClip, chooseClip, clip, dialog, moveCut, pick, project, readOnly, removeCut,
  removeThisClip, selected,
} from './studio.ts'
import { count, seconds, shortTime } from './words.ts'

const DRAG_TYPE = 'application/x-clipscript-cut'

function clipItems(): Item[] {
  const { clips } = project.value!
  const items: Item[] = clips.map((one) => ({
    text: one.name, hint: count(one.parts.length, 'cut'), checked: one.id === clip.value?.id,
    run: () => chooseClip(one.id),
  }))
  if (readOnly.value) return items
  items.push('line', { text: 'New clip', run: addNewClip },
    { text: 'Rename this clip', run: () => { dialog.value = { kind: 'rename', what: 'clip' } } })
  if (clips.length > 1) items.push({ text: 'Remove this clip', run: removeThisClip })
  return items
}

export function CutList() {
  const now = clip.value!
  const { parts } = now
  // If a cut in the list has the focus, it goes along to the one that is chosen next, so that
  // the ring is always around the cut that Delete removes.
  const list = useRef<HTMLDivElement>(null)
  const chosen = selected.value
  const focused = document.activeElement
  const inList = focused?.closest('.cuts') ? focused : null
  useLayoutEffect(() => {
    if (inList && !document.activeElement?.closest('.cut.sel'))
      list.current?.querySelector<HTMLElement>('.cut.sel .pick')?.focus()
  }, [chosen, parts])
  return (
    <section class="left" aria-label="Cuts">
      <div class="phead">
        <Menu className="btn quiet grow clipname" label={`Clip: ${now.name}. Switch clip`}
          items={clipItems}>
          <b class="ell">{now.name}</b>
        </Menu>
        <span class="small dim">{count(parts.length, 'cut')}</span>
      </div>
      <div class="scroll" ref={list}>
        {parts.length ? (
          <ol class="cuts" aria-label="Cuts, in the order they play">
            {parts.map((part, i) => <Cut key={part.id} part={part} index={i} total={parts.length} />)}
          </ol>
        ) : <NoCuts />}
      </div>
      <div class="whole">
        <div class="total">
          <b class="grow">Whole clip</b>
          <span class="num clipc" data-testid="length">{formatTime(clipLengthOf(now))}</span>
        </div>
      </div>
    </section>
  )
}

function NoCuts() {
  return (
    <div class="box dim nocuts">
      <b>No cuts yet</b>
      <p>Find a moment, then:</p>
      <p><kbd>I</kbd> where it starts</p>
      <p><kbd>O</kbd> where it ends</p>
      <p>Each cut lands here. They play from top to bottom.</p>
    </div>
  )
}

function Cut({ part, index, total }: { part: Part; index: number; total: number }) {
  const chosen = part.id === selected.value
  const [over, setOver] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => { if (chosen) row.current?.scrollIntoView({ block: 'nearest' }) }, [chosen, index])
  const [from, to] = [formatTime(part.start), formatTime(part.end)]
  const plays = seconds(partLength(part))
  const number = index + 1
  return (
    <li ref={row} class={`cut ${chosen ? 'sel' : ''} ${over ? 'over' : ''}`}
      draggable={!readOnly.value}
      onDragStart={(event) => {
        event.dataTransfer!.setData(DRAG_TYPE, part.id)
        event.dataTransfer!.effectAllowed = 'move'
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const moved = event.dataTransfer?.getData(DRAG_TYPE)
        if (!moved) return
        event.preventDefault()
        moveCut(moved, index)
      }}>
      <button class="pick" aria-current={chosen} onClick={() => pick(part.id)}
        onFocus={() => { if (selected.value !== part.id) pick(part.id) }}
        aria-label={`Cut ${number}, ${from} to ${to}, plays for ${plays}`}>
        <span class="th"><Picture at={part.start} /><b class="num">{number}</b></span>
        <span class="grow">
          <span class="num times-of" title={`${from} – ${to}`}>
            {shortTime(part.start)} – {shortTime(part.end)}</span>
          <span class="small dim ell line">{plays}</span>
        </span>
      </button>
      {chosen && !readOnly.value && (
        <div class="tools">
          <button class="ico s" disabled={!index} title="Play earlier (Alt+↑)"
            aria-label={`Move cut ${number} earlier`} onClick={() => moveCut(part.id, index - 1)}>
            <Icon name="up" />
          </button>
          <button class="ico s" disabled={number === total} title="Play later (Alt+↓)"
            aria-label={`Move cut ${number} later`} onClick={() => moveCut(part.id, index + 1)}>
            <Icon name="down" />
          </button>
          <button class="ico s" title="Remove cut (Delete)" aria-label={`Remove cut ${number}`}
            onClick={removeCut}>
            <Icon name="remove" />
          </button>
        </div>
      )}
    </li>
  )
}

const SIZE = { width: 112, height: 72 }
/** One small picture at a time, so that the player keeps the machine to itself. */
let queue: Promise<unknown> = Promise.resolve()

/** A small picture of the recording. It is read only once the row can be seen. */
function Picture({ at }: { at: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const file = reader.value
  useEffect(() => {
    if (!file) return undefined
    let live = true
    const watcher = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      watcher.disconnect()
      queue = queue.then(draw).catch(() => { /* A cut works without one. */ })
    })
    const draw = async () => {
      if (!live) return
      using frame = await file.frame(firstFrameFrom(at, shape.value!.rate))
      if (!frame || !live || !canvas.current) return
      const scale = Math.min(SIZE.width / frame.displayWidth, SIZE.height / frame.displayHeight)
      const width = Math.round(frame.displayWidth * scale)
      const height = Math.round(frame.displayHeight * scale)
      const full = frame.toVideoFrame()
      // Drawing a frame directly makes Chrome keep hundreds of megabytes. A bitmap can be closed.
      const small = await createImageBitmap(full,
        { resizeWidth: width, resizeHeight: height, resizeQuality: 'medium' })
        .finally(() => full.close())
      const context = canvas.current?.getContext('2d')
      context?.clearRect(0, 0, SIZE.width, SIZE.height)
      context?.drawImage(small, (SIZE.width - width) / 2, (SIZE.height - height) / 2)
      small.close()
    }
    // While an edge is dragged this waits for a rest.
    const timer = setTimeout(() => watcher.observe(canvas.current!), 150)
    return () => {
      live = false
      clearTimeout(timer)
      watcher.disconnect()
    }
  }, [at, file])
  return <canvas ref={canvas} {...SIZE} aria-hidden="true" />
}
