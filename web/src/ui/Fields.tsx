/** The settings of one effect, built from its description in steps.ts. */
import { type ComponentChildren, Fragment } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Place } from '../model/edit.ts'
import { DEFAULT_FONT_NAME, type Font, fontName, FONTS, isBuiltIn } from '../model/fonts.ts'
import { type Effect, POSITIONS, type Position, type Range } from '../model/project.ts'
import {
  type Field, limitProblem, type NumberField, type Option, readValue, shownValue, stepOf,
} from '../model/steps.ts'
import { formatTime } from '../model/time.ts'
import { effectTrouble } from '../script/generate.ts'
import { CropFields } from './Crop.tsx'
import { letGo } from './focus.ts'
import { failedFonts, fetchAllFonts, fetchFont, loadedFonts } from './fonts.ts'
import { missing } from './kept.ts'
import { type Item, Menu } from './Menu.tsx'
import { changeFile, giveTimes, moveEdge, set, typeInto, uploadFont } from './panel.ts'
import { finishedTime, project, readOnly, selectedIndex } from './studio.ts'
import { lengthText, typedTime } from './words.ts'

type PositionField = { kind: 'position'; key: string; label: string }
type Props<F = Field> = { effect: Effect; place: Place; field: F }
const valueOf = (effect: Effect, key: string) => (effect as unknown as Record<string, unknown>)[key]

export function Fields({ effect, place }: { effect: Effect; place: Place }) {
  const { fields, hides, inBrowser, note } = stepOf(effect.type)
  const about = note?.(effect as never, place.partId !== undefined)
  return (
    <div class="body">
      {fields.filter((field) => !hides?.(effect as never, field)).map((field) =>
        <One key={field.label} effect={effect} place={place} field={field} />)}
      {!inBrowser && <p class="hint small">Not heard in this browser, and not in videos saved here.
        It works when you run the script from the zip.</p>}
      {about && <p class="small dim">{about}</p>}
    </div>
  )
}

function One({ field, ...rest }: Props) {
  switch (field.kind) {
    case 'number': return <NumberBox {...rest} field={field} />
    case 'words': return <Words {...rest} field={field} />
    case 'range': return <Times {...rest} field={field} />
    case 'color': return <Colors {...rest} field={field} />
    case 'font': return <FontName {...rest} field={field} />
    case 'file': return <FileName {...rest} field={field} />
    case 'crop': return <CropFields effect={rest.effect} />
    case 'list': return <List {...rest} field={field} />
    case 'position': return <Chosen {...rest} field={field} />
    case 'choice': return <Chosen {...rest} field={field} />
  }
}

const inFinished = (at: number) => lengthText(finishedTime(selectedIndex.value, at))

/** A name, a control, and below it the reason if the last value can't be used. */
export function Line({ id, label, problem, under, children }: {
  id: string; label: string; problem?: string | null; under?: ComponentChildren
  children: ComponentChildren
}) {
  return (
    <div class="f">
      <div class="lab">{label}{under && <div>{under}</div>}</div>
      <div class="ctl">{children}</div>
      <p id={`${id}-problem`} class="wrong" role="alert">{problem}</p>
    </div>
  )
}

const idOf = ({ effect, field }: Props) => `${effect.id}-${field.key}-${field.kind}`
const described = (id: string, problem: string | null) =>
  problem ? { 'aria-invalid': true, 'aria-describedby': `${id}-problem` } : {}

/** The most a slider offers if only the project knows the limit. More can be typed. */
const SLIDER_MOST = 5

function NumberBox({ effect, place, field }: Props<NumberField>) {
  const id = idOf({ effect, place, field })
  const value = valueOf(effect, field.key) as number
  const shown = shownValue(field, value)
  const box = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const reset = () => { box.current!.value = shown; setProblem(null) }
  useLayoutEffect(reset, [shown])
  const apply = () => {
    const typed = box.current!.value
    if (typed === shown) return setProblem(null)
    const read = readValue(field, typed)
    const wrong = read === null ? `Type a number, such as ${shown}.`
      : limitProblem(field, read) ?? set(place, effect.id, field.key, read)
    setProblem(wrong)
    if (!wrong) box.current!.value = shownValue(field, read!)
  }
  return (
    <Line id={id} label={field.label} problem={problem}>
      <div class="row">
        <input type="range" class="grow" min={field.min} max={Math.max(field.slides ?? field.max ?? SLIDER_MOST, value)}
          step={field.step} value={value} disabled={readOnly.value} aria-label={field.label}
          aria-valuetext={shown} onPointerUp={(event) => letGo(event.currentTarget)} onInput={(event) =>
            setProblem(set(place, effect.id, field.key, Number(event.currentTarget.value)))} />
        <input ref={box} class="field num amount" disabled={readOnly.value} autocomplete="off"
          aria-label={`${field.label}, typed`} {...described(id, problem)} onBlur={apply}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => { if (event.key === 'Escape') reset() }} />
      </div>
    </Line>
  )
}

function Words({ effect, place, field }: Props) {
  const id = idOf({ effect, place, field })
  const words = valueOf(effect, field.key) as string
  const box = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useLayoutEffect(() => {
    // While someone types, the field is ahead of the project.
    if (document.activeElement === box.current) return
    box.current!.value = words
    setProblem(null)
  }, [words])
  const wanted = typeInto.value === effect.id
  useLayoutEffect(() => {
    if (!wanted) return
    typeInto.value = null
    box.current!.focus()
    box.current!.select()
  }, [wanted])
  // What was typed is kept, but there is no script until the words can be shown.
  void loadedFonts.value
  const shown = problem ?? effectTrouble(project.value!, place, effect.id)
  return (
    <Line id={id} label={field.label} problem={shown}>
      <input ref={box} class="field wide" placeholder="Type the text" autocomplete="off"
        disabled={readOnly.value} aria-label={field.label} {...described(id, shown)}
        onInput={(event) =>
          setProblem(set(place, effect.id, field.key, event.currentTarget.value))} />
    </Line>
  )
}

function Times({ effect, place, field }: Props<Extract<Field, { kind: 'range' }>>) {
  const id = idOf({ effect, place, field })
  const range = valueOf(effect, 'range') as Range | undefined
  const [problem, setProblem] = useState<string | null>(null)
  const what = place.partId ? 'cut' : 'clip'
  if (!range) return (
    <Line id={id} label={field.label} problem={problem}>
      <div class="row">
        <span class="grow">The whole {what}</span>
        {!readOnly.value && <button class="link small"
          onClick={() => setProblem(giveTimes(place, effect.id))}>Only a part</button>}
      </div>
    </Line>
  )
  const always = field.optional && !readOnly.value && (
    <button class="link" onClick={() => setProblem(set(place, effect.id, 'range', undefined))}>
      Whole {what}</button>
  )
  return (
    <Line id={id} label={field.label} problem={problem} under={always}>
      <div class="row span">
        {(['start', 'end'] as const).map((edge) => (
          <Fragment key={edge}>
            {edge === 'end' && <span>–</span>}
            <TimeBox at={range[edge]} label={edge === 'start' ? 'Starts' : 'Ends'}
              attributes={described(id, problem)} problem={setProblem}
              apply={(to) => moveEdge(place, effect.id, range, edge, to)} />
          </Fragment>
        ))}
      </div>
      {place.partId && (
        <div class="num small under"><span class="dim">In the clip</span> <span class="clipc">
          {inFinished(range.start)} – {inFinished(range.end)}</span></div>
      )}
    </Line>
  )
}

function TimeBox({ at, label, attributes, problem, apply }: {
  at: number; label: string; attributes: object
  problem: (text: string | null) => void; apply: (to: number) => string | null
}) {
  const box = useRef<HTMLInputElement>(null)
  const shown = formatTime(at)
  const reset = () => { box.current!.value = shown; problem(null) }
  useLayoutEffect(reset, [shown])
  return (
    <input ref={box} class="field num time" aria-label={label} disabled={readOnly.value}
      autocomplete="off" spellcheck={false} {...attributes}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => { if (event.key === 'Escape') reset() }}
      onBlur={() => {
        const typed = box.current!.value
        if (typed === shown) return problem(null)
        const to = typedTime(typed)
        const wrong = to === null ? 'Type a time like 31:09 or 31:09.5.' : apply(to)
        problem(wrong)
        if (!wrong) box.current!.value = formatTime(to!)
      }} />
  )
}

/** One of a few. Arrow keys move and choose, as in every group of this kind. */
export function Choice({ label, options, value, look = 'seg', choose }: {
  label: string; options: readonly (Option & { color?: string })[]; value: string | undefined
  look?: 'seg' | 'shapes' | 'pos' | 'colors'; choose: (value: string) => void
}) {
  const group = useRef<HTMLDivElement>(null)
  const inWords = look === 'seg' || look === 'shapes'
  const at = options.findIndex((one) => one.value === value)
  const onKeyDown = (event: KeyboardEvent) => {
    const across = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0
    const down = { ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0
    if (!across && !down || event.altKey || event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    const now = Math.max(0, at)
    let to = (now + across + down + options.length) % options.length
    if (look === 'pos') {
      const [column, row] = [now % 3 + across, Math.floor(now / 3) + down]
      if (column < 0 || column > 2 || row < 0 || row > 2) return
      to = row * 3 + column
    }
    choose(options[to]!.value)
    group.current!.querySelectorAll('button')[to]!.focus()
  }
  return (
    <div ref={group} class={look === 'shapes' ? 'seg shapes' : look} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((one, i) => (
        <button key={one.value} role="radio" aria-checked={i === at} disabled={readOnly.value}
          tabIndex={i === Math.max(0, at) ? 0 : -1} style={one.color && { background: one.color }}
          {...(!inWords && { 'aria-label': one.label, title: one.label })}
          onClick={() => { if (i !== at) choose(one.value) }}>{inWords && one.label}</button>
      ))}
    </div>
  )
}

/** As they lie on the picture. */
export const GRID: Position[] = ['top-left', 'top', 'top-right', 'left', 'center', 'right',
  'bottom-left', 'bottom', 'bottom-right']
const PLACES: Option[] = GRID.map((value) => ({
  value, label: `${value[0]!.toUpperCase()}${value.slice(1).replace('-', ' ')}`,
}))

function Chosen({ effect, place, field }: Props<PositionField | Extract<Field, { kind: 'choice' }>>) {
  const [problem, setProblem] = useState<string | null>(null)
  const id = idOf({ effect, place, field })
  const value = valueOf(effect, field.key) as string
  const choices = field.kind === 'choice' ? field.options : PLACES
  // "Fill screen" stands for every side to keep.
  const shown = field.kind === 'choice' && field.other && POSITIONS.includes(value as Position)
    ? field.other : value
  useLayoutEffect(() => setProblem(null), [effect])
  return (
    <Line id={id} label={field.label} problem={problem}>
      <Choice label={field.label} options={choices} value={shown}
        look={field.kind === 'choice' ? 'seg' : 'pos'}
        choose={(next) => setProblem(set(place, effect.id, field.key, next))} />
    </Line>
  )
}

const COLORS = [['#ffffff', 'White'], ['#ffd400', 'Yellow'], ['#ff5a4d', 'Red'], ['#5ad1ff', 'Blue']]
  .map(([value, label]) => ({ value: value!, label: label!, color: value! }))

/** #FD0 as #ffdd00, which is the only form that the browser's own picker knows. */
const long = (color: string) => color.toLowerCase().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3')

function Colors({ effect, place, field }: Props) {
  const value = long(valueOf(effect, field.key) as string)
  const choose = (color: string) => { set(place, effect.id, field.key, color) }
  return (
    <Line id={idOf({ effect, place, field })} label={field.label}>
      <div class="row">
        <Choice label={field.label} look="colors" options={COLORS} value={value} choose={choose} />
        <input type="color" value={value} disabled={readOnly.value} title="Another color"
          aria-label="Another color" class={COLORS.some((one) => one.value === value) ? '' : 'on'}
          onInput={(event) => choose(event.currentTarget.value)} />
      </div>
    </Line>
  )
}

/** The browser's name for a font once it is loaded, as `familyOf` in render/effects.ts. */
const family = (font: Font) => `"Studio Caption ${font}", var(--font)`

function FontName({ effect, place, field }: Props<Extract<Field, { kind: 'font' }>>) {
  const value = valueOf(effect, 'font') as Font | undefined
  const files = project.value!.media.filter((one) =>
    one.kind === 'font' && (one.id === value || !missing.value.has(one.id)))
  const name = fontName(value, files)
  const [problem, setProblem] = useState<string | null>(null)
  const choose = (font: Font | undefined) => { setProblem(set(place, effect.id, 'font', font)) }
  const items = (): Item[] => [
    { text: DEFAULT_FONT_NAME, font: '"Studio Caption", var(--font)', checked: !value, run: () => choose(undefined) },
    ...[...FONTS, ...files.map((one) => one.id)].map((one) => (
      { text: fontName(one, files), font: family(one), checked: one === value, run: () => choose(one) })),
    'line',
    { text: 'Upload a font…', run: () => { void uploadFont(place, effect.id).then(setProblem) } },
  ]
  return (
    <Line id={idOf({ effect, place, field })} label={field.label} problem={problem}>
      <Menu className="btn fontname" label={`Font: ${name}`} items={items} disabled={readOnly.value}
        onOpen={() => { void fetchAllFonts() }}>
        <span class="grow ell" style={{ fontFamily: value ? family(value) : undefined }}>{name}</span>
      </Menu>
      {value && isBuiltIn(value) && failedFonts.value.has(value) && <p class="wrong" role="alert">This font didn't load, so
        the text isn't checked. <button class="link" onClick={() => { void fetchFont(value) }}>Try again</button></p>}
    </Line>
  )
}

function List({ effect, place, field }: Props<Extract<Field, { kind: 'list' }>>) {
  const byMouse = useRef(false)
  return (
    <Line id={idOf({ effect, place, field })} label={field.label}>
      <select class="field" aria-label={field.label} disabled={readOnly.value}
        value={valueOf(effect, field.key) as string}
        onPointerDown={() => { byMouse.current = true }}
        onKeyDown={() => { byMouse.current = false }}
        onChange={(event) => {
          set(place, effect.id, field.key, event.currentTarget.value)
          // As with buttons: after the mouse, the keys belong to the picture again.
          if (byMouse.current) letGo(event.currentTarget)
        }}>
        {field.options.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
      </select>
    </Line>
  )
}

function FileName({ effect, place, field }: Props<Extract<Field, { kind: 'file' }>>) {
  const [problem, setProblem] = useState<string | null>(null)
  const name = project.value!.media.find((one) => one.id === valueOf(effect, 'mediaId'))?.name
  return (
    <Line id={idOf({ effect, place, field })} label={field.label} problem={problem}>
      <div class="row">
        <span class="grow ell" title={name}>{name}</span>
        {!readOnly.value && <button class="link" aria-label={`Change the file ${name}`}
          onClick={() => void changeFile(place, effect.id, field.file).then(setProblem)}>
          Change</button>}
      </div>
    </Line>
  )
}
