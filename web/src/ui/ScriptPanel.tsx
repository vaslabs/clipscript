import type { VNode } from 'preact'
import { kindAt, whyNoScript } from '../script/why.ts'
import { fontName } from '../model/fonts.ts'
import { failedFonts, fontsIn, loadedFonts } from './fonts.ts'
import { copy, scriptOf, showSpot } from './panel.ts'
import { clip, project, selectedIndex } from './studio.ts'

export function ScriptPanel() {
  const { id } = clip.value!
  const text = scriptOf(project.value!, id)
  if (typeof text !== 'string') {
    const { message, at } = text
    if (!at) return <p class="box dim">{message}</p>
    return (
      <div class="box stack">
        <p class="hint">There is no script yet. {whyNoScript(clip.value!, text)}</p>
        <button class="btn" onClick={() => showSpot(id, at)}>
          Show this {kindAt(clip.value!, at)}</button>
      </div>
    )
  }
  const absent = fontsIn([clip.value!]).filter((one) => !loadedFonts.value.has(one))
  const unchecked = absent.filter((one) => failedFonts.value.has(one))
  const loading = absent.find((one) => !failedFonts.value.has(one))
  // Only then it is known whether the command line would take its texts.
  if (loading) return <p class="box dim">Loading the font {fontName(loading, project.value!.media)}…</p>
  return (
    <>
      <div class="box row about-script">
        <p class="small dim grow">Written from your edits, and included in the zip. It can't be
          edited here.</p>
        <button class="btn" onClick={() => copy('Script', text)}>Copy</button>
      </div>
      {unchecked.length > 0 && <p class="box hint">Not checked, because their fonts didn't load: texts
        in {unchecked.map((one) => fontName(one, project.value!.media)).join(', ')}.</p>}
      <div class="scroll paper" tabIndex={0} role="region" aria-label="Script">
        <div class="code">{colored(text, selectedIndex.value)}</div>
      </div>
    </>
  )
}

const TOKEN = /(;.*$)|("(?:[^"\\]|\\.)*")|(:[a-z][\w-]*)|((?<![\w-])\d[\d:.]*s?)/g
const KINDS = ['c', 's', 'k', 'n']

function colored(text: string, chosen: number): VNode[] {
  let cut = -1
  let inside = false
  return text.trimEnd().split('\n').map((line, i) => {
    if (/^\s*\(-> rec-\d+$/.test(line)) { cut++; inside = true }
    else if (/^ {4}\S/.test(line)) inside = false
    return (
      <span key={i} class={`l ${inside && cut === chosen ? 'on' : ''}`}>
        {tokens(line)}{'\n'}
      </span>
    )
  })
}

function tokens(line: string): (string | VNode)[] {
  const pieces: (string | VNode)[] = []
  let end = 0
  for (const match of line.matchAll(TOKEN)) {
    pieces.push(line.slice(end, match.index))
    const kind = KINDS[match.slice(1).findIndex((one) => one !== undefined)]
    pieces.push(<span key={match.index} class={kind}>{match[0]}</span>)
    end = match.index + match[0].length
  }
  return [...pieces, line.slice(end)]
}
