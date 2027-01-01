import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from './icons.tsx'

export type Item = { text: string; hint?: string; checked?: boolean; font?: string; run: () => void } | 'line'

/** A button that opens a list of actions. Arrows move in it and Escape closes it. */
export function Menu({ label, className, items, disabled, onOpen, children }: {
  label?: string; className: string; items: () => Item[]; disabled?: boolean; onOpen?: () => void
  children: ComponentChildren
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return undefined
    // The one that is chosen, or the first.
    ;(list.current?.querySelector<HTMLElement>('[aria-checked=true]') ?? list.current?.querySelector('button'))?.focus()
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!list.current?.contains(target) && !button.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  const onKeyDown = (event: KeyboardEvent) => {
    // The menu has the keyboard to itself.
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      setOpen(false)
      button.current?.focus()
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const all = [...list.current!.querySelectorAll('button')]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    all.at((at + step) % all.length)?.focus()
  }

  const box = open ? button.current!.getBoundingClientRect() : null
  // Above the button if there is no room below it. An action is 34 pixels high.
  const room = box ? window.innerHeight - box.bottom - 12 : 0
  const above = open && items().length * 34 > room && box!.top > room
  return (
    <>
      <button ref={button} class={className} aria-haspopup="menu" aria-expanded={open}
        aria-label={label} disabled={disabled} onClick={() => {
          if (!open) onOpen?.()
          setOpen(!open)
        }}>
        {children}<Icon name="more" />
      </button>
      {box && (
        <div ref={list} class="menu" role="menu" onKeyDown={onKeyDown}
          style={{ left: `${Math.min(box.left, window.innerWidth - 240)}px`,
            ...(above ? { bottom: `${window.innerHeight - box.top + 2}px` } : { top: `${box.bottom + 2}px` }) }}>
          {items().map((item, i) => item === 'line' ? <hr key={i} /> : (
            <button key={i} role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              onClick={(event) => {
                setOpen(false)
                // After the mouse, the keyboard goes back to the picture, so Space plays.
                if (event.detail === 0) button.current?.focus()
                item.run()
              }}>
              {item.checked !== undefined
                && <span style="width:16px">{item.checked && <Icon name="ok" />}</span>}
              <span class="grow ell" style={item.font && { fontFamily: item.font }}>{item.text}</span>
              {item.hint && <span class="dim small">{item.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
