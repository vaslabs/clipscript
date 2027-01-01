import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Place } from '../model/edit.ts'
import type { Clip, Effect, Media } from '../model/project.ts'
import { offered, orderWarning, shapeOf, stepOf } from '../model/steps.ts'
import { clipLengthOf, formatTime } from '../model/time.ts'
import { effectTrouble } from '../script/generate.ts'
import {
  add, addWithFile, bringBack, chosenPlace, effectsIn, fix, focusRow, move, openEffect, remove, reshape,
} from './panel.ts'
import { OtherShapes } from './Crop.tsx'
import { Choice, Fields } from './Fields.tsx'
import { cameByMouse, focusOn, focusRowOf } from './focus.ts'
import { Icon } from './icons.tsx'
import { broken, missingIn } from './kept.ts'
import { loadedFonts } from './fonts.ts'
import { clip, project, readOnly, selectedIndex } from './studio.ts'
import { lengthText } from './words.ts'

/** What can be added to the chosen cut or the whole clip, and what is there. */
export function Effects() {
  const place = chosenPlace()
  const effects = effectsIn(clip.value!, place)
  const box = useKeptFocus(place, effects)
  return (
    <div ref={box}>
      {!readOnly.value && <Buttons key={place.partId} inCut={place.partId !== undefined} />}
      {!readOnly.value && place.partId && <WholeButtons clipId={place.clipId} />}
      {effects.length > 0 && <List key={place.partId ?? place.clipId} place={place} effects={effects} />}
      <OtherShapes />
    </div>
  )
}

/** If the effect with the focus goes away, the next one gets it, or the first button. */
function useKeptFocus({ clipId, partId }: Place, effects: Effect[]) {
  const box = useRef<HTMLDivElement>(null)
  const before = useRef({ key: '', effects })
  const key = `${clipId} ${partId}`
  const focused = document.activeElement
  const row = focused?.closest('.fx li')
  const index = row ? [...row.parentElement!.children].indexOf(row) : -1
  const mouse = focused !== null && cameByMouse(focused)
  useLayoutEffect(() => {
    const was = before.current
    before.current = { key, effects }
    const had = was.key === key ? was.effects[index] : undefined
    if (!had || effects.some((one) => one.id === had.id)) return
    const rows = box.current!.querySelectorAll<HTMLElement>('.fx .t')
    focusOn(rows[Math.min(index, rows.length - 1)] ?? box.current!.querySelector<HTMLElement>('.chips button'),
      mouse)
  }, [key, effects])
  return box
}

function Buttons({ inCut }: { inCut: boolean }) {
  const [more, setMore] = useState(false)
  const where = inCut ? `cut ${selectedIndex.value + 1}` : 'the whole clip'
  return (
    <div role="group" aria-label={`Add to ${where}`}>
      <span class="lbl">Add to {where}</span>
      <div class="chips">
        {offered(inCut ? 'cut' : 'clip', more).map(({ type, name, about }) => (
          <button key={type} class="btn" title={about}
            onClick={(event) => {
              if (type === 'music' || type === 'logo') return void addWithFile(type)
              add(type)
              // As after a click on its row.
              if (event.detail && type !== 'text') focusRow.value = openEffect.value
            }}>
            {name}</button>
        ))}
        <button class="btn quiet" aria-expanded={more}
          onClick={() => setMore(!more)}>{more ? 'Fewer' : 'More'}</button>
      </div>
    </div>
  )
}

/** What only the whole clip can have, so that nobody has to find that place first. */
function WholeButtons({ clipId }: { clipId: string }) {
  return (
    <div role="group" aria-label="Add to the whole clip">
      <span class="lbl">Add to the whole clip</span>
      <div class="chips">
        {offered('clip', false).filter(({ cut }) => !cut).map(({ type, name, about }) => (
          <button key={type} class="btn" title={about}
            onClick={(event) => {
              if (type === 'music' || type === 'logo') return void addWithFile(type, { clipId })
              add(type, { clipId })
              if (event.detail) focusRow.value = openEffect.value
            }}>
            {name}</button>
        ))}
      </div>
    </div>
  )
}

const DRAG_TYPE = 'application/x-clipscript-effect'

function List({ place, effects }: { place: Place; effects: Effect[] }) {
  const list = useRef<HTMLOListElement>(null)
  /** What gets the focus after a change by keyboard: the row, and a button in it. */
  const next = useRef<{ row: number; button: string } | null>(null)
  useLayoutEffect(() => {
    const wanted = next.current
    next.current = null
    if (!wanted) return
    const row = list.current?.children[wanted.row]
    const button = row?.querySelector<HTMLElement>(`${wanted.button}:not(:disabled)`)
      ?? row?.querySelector<HTMLElement>('.t')
    button?.focus()
  }, [effects])

  const moveBy = (index: number, by: number, button: string | null) => {
    const to = index + by
    if (to < 0 || to >= effects.length) return
    if (button) next.current = { row: to, button }
    move(place, effects[index]!.id, to)
  }
  return (
    <>
      <span class="lbl">Effects, applied from top to bottom</span>
      <ol ref={list} class="fx" aria-label="Effects, applied from top to bottom">
        {effects.map((effect, i) => (
          <Row key={effect.id} place={place} effects={effects} index={i} moveBy={moveBy} />
        ))}
      </ol>
    </>
  )
}

function Row({ place, effects, index, moveBy }: {
  place: Place; effects: Effect[]; index: number
  moveBy: (index: number, by: number, button: string | null) => void
}) {
  const effect = effects[index]!
  const { name, summary } = stepOf(effect.type)
  const open = openEffect.value === effect.id
  const row = useRef<HTMLLIElement>(null)
  const [over, setOver] = useState(false)
  useLayoutEffect(() => {
    if (!open) return
    const box = row.current!
    const tall = box.offsetHeight > (box.closest('.scroll')?.clientHeight ?? 0)
    box.scrollIntoView({ block: tall ? 'start' : 'nearest' })
  }, [open, index])
  const focus = focusRow.value === effect.id
  useLayoutEffect(() => {
    if (!focus) return
    focusRow.value = null
    focusRowOf(row.current!)
  }, [focus])
  const now = project.value!
  const warning = orderWarning(clip.value!, effects, index)
  void loadedFonts.value
  const problem = effectTrouble(now, place, effect.id)
  // While it is open, the reason is next to the words.
  const trouble = open ? null : problem
  const file = 'mediaId' in effect ? effect.mediaId : undefined
  const gone = missingIn(now).find((one) => one.id === file)
    ?? now.media.find((one) => one.id === file && broken.value.has(one.id))
  const note = `${effect.id}-note`
  const what = summary(effect as never, now.media)
  // Text usually lasts as long as the cut or clip, or has times that its words would hide.
  const range = effect.type !== 'shake' && 'range' in effect ? effect.range : undefined
  const [from, to] = range ? [formatTime(range.start), formatTime(range.end)] : []
  const incomplete = problem !== null || effect.type === 'text' && !effect.words.trim()
  return (
    <li ref={row} class={`${open ? 'open' : ''} ${over ? 'over' : ''}`}
      onKeyDown={(event) => {
        // Keys act on the effect that has the focus, not on its cut.
        const target = event.target as Element
        const onRow = target.closest('.h') !== null
        const by = event.altKey ? { ArrowUp: -1, ArrowDown: 1 }[event.key] : undefined
        if (event.key !== 'Delete' && !by) return
        if (target.matches('input:not([type=range], [type=color]), select')) return
        event.stopPropagation()
        event.preventDefault()
        if (readOnly.value) return
        if (by) moveBy(index, by, '.t')
        else if (onRow && !event.repeat) remove(place, effect)
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const id = event.dataTransfer?.getData(DRAG_TYPE)
        if (!id) return
        event.preventDefault()
        move(place, id, index)
      }}>
      <div class="h" draggable={!readOnly.value} onDragStart={(event) => {
        event.dataTransfer!.setData(DRAG_TYPE, effect.id)
        event.dataTransfer!.effectAllowed = 'move'
      }}>
        <button class="t" aria-expanded={open} aria-label={name + (what && `, ${what}`)
            + (range ? `, ${from} to ${to}` : '')}
          {...((warning || trouble || gone) && { 'aria-describedby': note })}
          onClick={() => { openEffect.value = open ? null : effect.id }}>
          <b>{name}</b><span class={`${incomplete ? 'warn' : 'dim'} small ell`}>{what}</span>
          {range && <span class="dim small num nowrap">{from} – {to}</span>}
        </button>
        {open && !readOnly.value && effects.length > 1 && (
          <>
            <button class="ico s up" disabled={index === 0} title="Apply earlier (Alt+↑)"
              aria-label="Apply earlier"
              onClick={(event) => moveBy(index, -1, event.detail ? null : '.up')}><Icon name="up" /></button>
            <button class="ico s down" disabled={index === effects.length - 1}
              title="Apply later (Alt+↓)" aria-label="Apply later"
              onClick={(event) => moveBy(index, 1, event.detail ? null : '.down')}><Icon name="down" /></button>
          </>
        )}
        {!readOnly.value && (
          <button class="ico s" title="Remove (Delete)" aria-label={`Remove ${name}`}
            onClick={() => remove(place, effect)}><Icon name="remove" /></button>
        )}
      </div>
      {(warning || trouble || gone) && (
        <p id={note} class="note">
          {gone && <Missing media={gone} />}
          {trouble && <span class="wrong">{trouble} </span>}
          {warning?.text}
          {warning?.fix && !readOnly.value && <> <button class="link"
            onClick={() => fix(place, effect, warning.fix)}>{
              warning.fix === 'vertical' ? 'Make it vertical again' : 'Fix the order'}</button></>}
        </p>
      )}
      {open && <Fields effect={effect} place={place} />}
    </li>
  )
}

/** For music and logos that this browser doesn't have, such as after an import without them. */
function Missing({ media }: { media: Media }) {
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <span class="wrong">{problem ?? `${media.name} ${broken.value.has(media.id) ? "can't be read" : 'is missing'}.`} {!readOnly.value && <button
      class="link" aria-label={`Choose ${media.name} again`}
      onClick={() => void bringBack(media).then(setProblem)}>Choose it again</button>} </span>
  )
}

/** The clip's length and shape. The shape is written into every cut, before its text. */
export function WholeClip({ of }: { of: Clip }) {
  const { shape, picture } = shapeOf(of)
  return (
    <>
      <h2>Whole clip <span class="clipc num">{lengthText(clipLengthOf(of, project.value!.media))}</span></h2>
      <div class="f">
        <span class="lab">Shape</span>
        <div class="ctl">
          <Choice label="Shape" value={shape} choose={(to) => reshape(to as 'vertical' | 'original')}
            options={[{ value: 'original', label: 'Original' }, { value: 'vertical', label: 'Vertical' }]} />
          {shape === 'mixed' && <span class="dim small"> Set per cut</span>}
          {shape === 'cropped' && <span class="dim small"> Cropped</span>}
        </div>
      </div>
      {shape === 'vertical' && (
        <div class="f">
          <span class="lab">Picture</span>
          <div class="ctl">
            <Choice label="Picture" value={picture} choose={(to) => reshape(to as 'center' | 'blur')}
              options={[{ value: 'center', label: 'Fill screen' }, { value: 'blur', label: 'Whole picture' }]} />
          </div>
          <p class="small dim below">{picture === 'blur' ? 'Blurred edges fill the rest.'
            : 'Each cut can keep its own side: choose the cut, then Vertical.'}</p>
        </div>
      )}
    </>
  )
}
