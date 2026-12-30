/** The title of the browser's tab, for people who look at something else while a video is made. */
const USUAL = document.title

let waiting = new AbortController()
/** Another title, or the usual one. */
export function setTitle(words = USUAL): void {
  waiting.abort()
  document.title = words
}

const isHere = () => document.visibilityState === 'visible' && document.hasFocus()

/** Stays until the person is back on the page. Not shown at all if they are there. */
export function titleUntilBack(words: string): void {
  setTitle()
  if (isHere()) return
  document.title = words
  waiting = new AbortController()
  const look = () => { if (isHere()) setTitle() }
  addEventListener('focus', look, { signal: waiting.signal })
  document.addEventListener('visibilitychange', look, { signal: waiting.signal })
}
