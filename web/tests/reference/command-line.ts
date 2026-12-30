/** Runs the real command-line tool, on small media made here. */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Media } from '../../src/model/project.ts'
import { run } from '../media.ts'

export const ROOT = resolve(import.meta.dirname, '../../..')
const runs = promisify(execFile)

/** Call `make` in beforeAll: Playwright can run a file's hooks again after `remove`. */
export function temporaryFolder(): { path: string; make: () => void; remove: () => void } {
  const path = mkdtempSync(join(tmpdir(), 'studio-'))
  return { path, make: () => { mkdirSync(path, { recursive: true }) }, remove: () => rmSync(path, { recursive: true, force: true }) }
}

export type Outcome = { ok: boolean; output: string }

/** Runs one of the project's scripts, such as check.sh. Its own step list only, no personal ones. */
export async function tool(name: string, args: string[], cwd = ROOT, input = ''): Promise<Outcome> {
  const env = { ...process.env, CLIPSCRIPT_EXTENSIONS: join(tmpdir(), 'studio-no-extensions') }
  try {
    const running = runs(join(ROOT, name), args, { cwd, env, maxBuffer: 2 ** 28 })
    running.child.stdin!.end(input)
    const { stdout } = await running
    return { ok: true, output: stdout }
  } catch (error) {
    // A program that crashed says nothing itself; only the signal tells.
    const { stderr, signal, message } = error as Error & { stderr?: string; signal?: string }
    return { ok: false, output: stderr || (signal ? `${name} was stopped by ${signal}.` : message) }
  }
}

/** Does work on every item, a few at a time. */
export async function inParallel<T, R>(items: T[], work: (item: T, index: number) => Promise<R>) {
  const results: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(4, Math.max(2, cpus().length)) }, async () => {
    for (let i = next++; i < items.length; i = next++) results[i] = await work(items[i]!, i)
  }))
  return results
}

/** The seconds that check.sh reports, from "goal.clj is fine: 1920x1080, 60 fps, 00:09.9, ...". */
export function reportedLength(output: string): number {
  const match = /, (\d+):(\d+(?:\.\d+)?), (?:with|no) sound/.exec(output)
  if (!match) throw new Error(`no length in: ${output}`)
  return Number(match[1]) * 60 + Number(match[2])
}

function picture(size: string, rate: string, seconds: number): string[] {
  return ['-f', 'lavfi', '-i', `testsrc=s=${size}:r=${rate}:d=${seconds}`]
}

function tone(seconds: number): string[] {
  return ['-f', 'lavfi', '-i', `sine=d=${seconds}`]
}

/** Files with the kind of names people have. */
export function makeMedia(folder: string): Media[] {
  const quick = ['-c:v', 'libx264', '-preset', 'ultrafast']
  const make = (name: string, kind: Media['kind'], args: string[], facts: Partial<Media>): Media => {
    const path = join(folder, name)
    run('ffmpeg', ['-v', 'error', '-y', ...args, path])
    const media: Media = {
      id: `m-${name.length}-${kind}`, kind, name, size: statSync(path).size, lastModified: 1, ...facts,
    }
    if (kind !== 'image') {
      media.duration = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
        '-of', 'csv=p=0', path]).toString())
    }
    return media
  }
  return [
    make('my match (1).mkv', 'recording', [...picture('320x180', '60', 12), ...tone(12), ...quick],
      { width: 320, height: 180, fps: [60, 1], hasAudio: true }),
    make('it\'s "the" goal; café.mp4', 'recording', [...picture('240x240', '30000/1001', 9), ...quick],
      { width: 240, height: 240, fps: [30000, 1001], hasAudio: false }),
    make('long.mkv', 'recording', [...picture('160x90', '2', 4000), ...quick],
      { width: 160, height: 90, fps: [2, 1], hasAudio: false }),
    make('Τραγούδι #1 100%.wav', 'music', tone(5), { hasAudio: true }),
    make('logo [final].png', 'image',
      ['-f', 'lavfi', '-i', 'color=red:s=40x20', '-frames:v', '1'], { width: 40, height: 20 }),
  ]
}
