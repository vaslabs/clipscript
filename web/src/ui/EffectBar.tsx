/** When the open effect is there, as a bar under its cut. Its ends and the bar itself can be dragged. */
import type { Range } from '../model/project.ts'
import { stepOf } from '../model/steps.ts'
import { formatTime } from '../model/time.ts'
import { chosenPlace, dragTimes, effectsIn, openEffect, tab } from './panel.ts'
import { clip, leaveCut, readOnly } from './studio.ts'
import { listen } from './Timeline.tsx'
import { pause } from './views.ts'

/** The open effect, if it is there for a part of the time only. Notes shows no effects. */
export function timedEffect() {
  if (tab.value === 'notes') return null
  const place = chosenPlace()
  const effect = effectsIn(clip.value!, place).find((one) => one.id === openEffect.value)
  return effect && 'range' in effect && effect.range ? { place, effect, range: effect.range } : null
}

/** What is dragged: one end, or all of it. */
export type Held = 'start' | 'end' | 'all'

/**
 * `from` and `to` are shares of the lane. `at` gives the times after moving by a share of the
 * lane, and shows the moment that is dragged.
 */
export function EffectBar({ from, to, bottom, at }: {
  from: number; to: number; bottom: string; at: (held: Held, by: number, range: Range) => Range
}) {
  const { place, effect, range } = timedEffect()!
  const { name } = stepOf(effect.type)
  const hold = (event: PointerEvent, held: Held) => {
    event.stopPropagation()
    if (event.button !== 0 || readOnly.value) return
    event.preventDefault()
    leaveCut()
    pause()
    const { width } = (event.currentTarget as Element).closest('.lane')!.getBoundingClientRect()
    const drag = dragTimes(place, effect.id)
    // It moves as far as the pointer does, so a click alone changes nothing.
    listen(({ clientX }) => {
      const by = (clientX - event.clientX) / width
      drag.move(by === 0 ? range : at(held, by, range))
    }, drag.end)
  }
  return (
    <div class="fxbar" data-testid="effect-bar" style={{ left: `${from * 100}%`,
      width: `max(4px, ${(to - from) * 100}%)`, bottom }}
      title={`${name}, ${formatTime(range.start)} – ${formatTime(range.end)}`}
      onPointerDown={(event) => hold(event, 'all')}>
      <span class="ell">{name}</span>
      {!readOnly.value && (
        <>
          <i class="hd a" onPointerDown={(event) => hold(event, 'start')} />
          <i class="hd b" onPointerDown={(event) => hold(event, 'end')} />
        </>
      )}
    </div>
  )
}
