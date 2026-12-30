/** The timeline of the finished clip. All of it is always in view. */
import { useSignalEffect } from '@preact/signals'
import { useRef } from 'preact/hooks'
import { formatTime } from '../model/time.ts'
import { frame, goTo, plan, playing, time } from './finished.ts'
import { firstsOf } from './moments.ts'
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
        {now && <><CutBlocks /><Playhead /></>}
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
