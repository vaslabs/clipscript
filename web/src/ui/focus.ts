/** Where the keyboard is after the mouse was used. */

/** The row that the mouse left the focus on. To the browser it looks as if Tab had gone there. */
let byMouse: Element | null = null
document.addEventListener('focusout', () => { byMouse = null })

/** Space plays, unless a button was reached with Tab. */
export const pressedByKeys = (target: Element) =>
  target !== byMouse && target.matches('button:focus-visible, [type=color]:focus-visible')

export const cameByMouse = (element: Element) => element === byMouse
export function focusOn(element: HTMLElement | null | undefined, mouse: boolean): void {
  element?.focus({ preventScroll: mouse })
  byMouse = mouse && element ? element : null
}

export function focusRowOf(element: Element): boolean {
  const row = element.closest('.fx li')?.querySelector<HTMLElement>('.t')
  focusOn(row, true)
  return row !== undefined && row !== null
}

/**
 * After the mouse, the keys belong to the picture again: Space plays and arrows step. In an
 * effect the focus goes to its row, so that Delete removes the effect and not its cut.
 */
export function letGo(element: HTMLElement): void {
  if (!focusRowOf(element)) element.blur()
}
