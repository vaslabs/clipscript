import { render } from 'preact'
import { App } from './App.tsx'
import { letGo } from './focus.ts'
import { sweep } from './handover.ts'
import { unstoredIn } from './kept.ts'
import { followAddress, isExported, project, saved, saver, saving } from './studio.ts'

// A click with the mouse doesn't leave the keyboard on the button, so Space still plays. It runs
// before the button's own action, which may put the focus somewhere on purpose.
document.addEventListener('click', (event) => {
  const focused = document.activeElement
  if (event.detail > 0 && focused?.matches('button')) letGo(focused as HTMLElement)
}, { capture: true })

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saver.hurry()
})
addEventListener('pagehide', () => saver.hurry())
addEventListener('beforeunload', (event) => {
  saver.hurry()
  if (saving.value) event.preventDefault()
  // Otherwise it asks before closing only if storing failed. Otherwise there is time to finish.
  if ((saved.value.kind === 'failed' || unstoredIn(project.value).length) && !isExported()) event.preventDefault()
})
addEventListener('hashchange', () => void followAddress())

render(<App />, document.getElementById('app')!)
void followAddress()
void sweep()
