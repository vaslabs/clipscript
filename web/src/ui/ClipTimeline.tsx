/** The timeline of the finished clip. All of it is always in view. */
import { useSignalEffect } from '@preact/signals'
import { useRef } from 'preact/hooks'
import { floorToMillisecond, formatTime, joinedLengthOf } from '../model/time.ts'
import { EffectBar, timedEffect } from './EffectBar.tsx'
import { frame, goTo, plan, playing, time } from './finished.ts'
import { firstsOf, frameIn, framesOf, momentAt } from './moments.ts'
import { openIn } from './panel.ts'
import { clip, leaveCut, pick, project, selected } from './studio.ts'
import { clamp, follow, Marks } from './Timeline.tsx'
import { pause } from './views.ts'
import { seconds } from './words.ts'

/** Below this width in pixels, a block has no room for its number. */
const NUMBER_FROM = 18

function scrub(event: PointerEvent): void {
  leaveCut()
  seekAlong(event, event.currentTarget as HTMLElement)
}
function seekAlong(event: PointerEvent, lane: HTMLElement): void {
  pause()
  const { frameCount } = plan.value!
  follow(event, lane, (share) =>
    goTo(Math.min(frameCount - 1, Math.floor(share * frameCount))))
}

function Playhead() {
  const head = useRef<HTMLDivElement>(null)
  useSignalEffect(() => {
    head.current!.style.left = `${frame.value / (plan.value?.frameCount ?? 1) * 100}%`
  })
  return <div class="head" ref={head} />
}

export function ClipTimeline() {
  const now = plan.value
  return (
    <>
      <div class="g">Music</div>
      <div class="lane" onPointerDown={now ? scrub : undefined}>
        {now && <><MusicBlocks length={now.duration} /><Playhead /></>}
      </div>
      <div class="g clipc">Finished clip</div>
      {now ? <Ruler length={now.duration} /> : <div class="lane ruler" />}
      <div class="g">Cuts</div>
      <div class="lane" data-testid="clip-cuts" onPointerDown={now ? scrub : undefined}>
        {now && <><CutBlocks /><TimedBar /><Playhead /></>}
      </div>
    </>
  )
}

function MusicBlocks({ length }: { length: number }) {
  const music = clip.value!.finish.flatMap((one) => one.type === 'music'
    ? [{ id: one.id, file: project.value!.media.find(({ id }) => id === one.mediaId) }] : [])
  return (
    <>
      {music.map(({ id, file }, i) => (
        <button key={id} class="blk music" tabIndex={-1} title={file?.name}
          style={{ left: 0, width: `${clamp((file?.duration ?? length) / length, 0, 1) * 100}%`,
            top: `${i / music.length * 100}%`, height: `${100 / music.length}%` }}
          onPointerDown={(event) => { event.stopPropagation(); openIn(id) }}>
          {music.length < 3 && <span class="ell">{file?.name}</span>}</button>
      ))}
    </>
  )
}

function CutBlocks() {
  const { duration, frameCount } = plan.value!
  const firsts = firstsOf(plan.value!)
  return (
    <>
      {clip.value!.parts.map((part, i) => {
        const from = firsts[i]
        if (from === undefined) return null
        const share = ((firsts[i + 1] ?? frameCount) - from) / frameCount
        const chosen = part.id === selected.value
        return (
          <button key={part.id} class={`blk ${chosen ? 'sel' : ''}`} tabIndex={-1} aria-label={`Cut ${i + 1}`}
            title={`Cut ${i + 1}, plays for ${seconds(share * duration)}`}
            style={{ left: `${from / frameCount * 100}%`, width: `max(3px, ${share * 100}%)`,
              top: '1px', bottom: '1px' }}
            onPointerDown={(event) => {
              // The chosen cut lets the pointer through to the playhead.
              if (chosen || event.button !== 0) return
              event.stopPropagation()
              pick(part.id)
              seekAlong(event, event.currentTarget.parentElement!)
            }}>
            {share * innerWidth >= NUMBER_FROM && i + 1}</button>
        )
      })}
    </>
  )
}

/** The open effect. Its times are read from the frames, because slow motion stretches them. */
function TimedBar() {
  const timed = timedEffect()
  const now = plan.value!
  const { media } = project.value!
  const of = clip.value!
  const frames = timed && framesOf(now, of, media, timed.place, timed.effect.id)
  if (!frames) return null
  const { frameCount } = now
  const { partId } = timed!.place
  const index = of.parts.findIndex((one) => one.id === partId)
  const firsts = firstsOf(now)
  const [low, high] = partId ? [firsts[index]!, firsts[index + 1] ?? frameCount] : [0, frameCount]
  const last = partId ? of.parts[index]!.end : joinedLengthOf(of, media)
  /** When a frame starts. The one after the last is the end. */
  const timeOf = (n: number) => n >= high ? last
    : partId ? momentAt(now, n).at : floorToMillisecond(n / frameCount * last)
  const [from, to] = [frames[0], frames[1] + 1]
  // Changing when slow motion is moves the frames after it, so the moment counts, not the frame.
  const show = (n: number) => goTo(partId && timed!.effect.type === 'slow'
    ? frameIn(plan.value!, index, momentAt(now, n).at) : n)
  return (
    <EffectBar from={from / frameCount} to={to / frameCount} bottom="2px" at={(held, by, range) => {
      const shift = Math.round(by * frameCount)
      if (held === 'end') {
        const end = clamp(to + shift, from + 1, high)
        show(end - 1)
        return { ...range, end: timeOf(end) }
      }
      const start = clamp(from + shift, low, held === 'all' ? high - (to - from) : to - 1)
      show(start)
      return { start: timeOf(start), end: held === 'all' ? timeOf(start + to - from) : range.end }
    }} />
  )
}

function Ruler({ length }: { length: number }) {
  const lane = useRef<HTMLDivElement>(null)
  useSignalEffect(() => {
    const at = time.value
    if (playing.value) return
    lane.current!.setAttribute('aria-valuenow', String(Math.round(at)))
    lane.current!.setAttribute('aria-valuetext', formatTime(at))
  })
  return (
    <div class="lane ruler" ref={lane} role="slider" tabIndex={0} aria-label="Finished clip"
      aria-valuemin={0} aria-valuemax={Math.round(length)} onPointerDown={scrub}
      onKeyDown={(event) => {
        const { frameCount } = plan.value!
        const to = { Home: 0, End: frameCount - 1, PageUp: frame.value + frameCount / 10,
          PageDown: frame.value - frameCount / 10 }[event.key]
        if (to === undefined || event.ctrlKey || event.altKey) return
        event.preventDefault()
        leaveCut()
        pause()
        goTo(clamp(to, 0, frameCount - 1))
      }}>
      <Marks start={0} length={length} end={length} />
      <Playhead />
    </div>
  )
}
