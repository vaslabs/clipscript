import type { VNode } from 'preact'
import { generateScript, ScriptProblem } from '../script/generate.ts'
import { clip, project, say, selectedIndex } from './studio.ts'

export function ScriptPanel() {
  let text: string
  try {
    text = generateScript(project.value!, clip.value!.id)
  } catch (error) {
    if (!(error instanceof ScriptProblem)) throw error
    return <p class="box dim">{error.message}</p>
  }
  const copy = () => navigator.clipboard.writeText(text).then(() => say('Script copied.'),
    () => say("The browser didn't allow copying. Select the text and press Ctrl+C.", { bad: true }))
  return (
    <>
      <div class="box row about-script">
        <p class="small dim grow">Written from your edits, and included in the zip. It can't be
          edited here.</p>
        <button class="btn" onClick={copy}>Copy</button>
      </div>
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
