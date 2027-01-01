/** Gets everything ready that a clip needs to be saved as a video. */
import { type Font, fontName, isBuiltIn } from '../model/fonts.ts'
import type { Clip, Id, Media, Project } from '../model/project.ts'
import type { SaveCheck, SaveProblem, SaveRequest } from '../render/save.ts'
import { ScriptProblem } from '../script/generate.ts'
import { kindAt, whyNoScript } from '../script/why.ts'
import { type Music, openExtra } from './extras.ts'
import { fetchFonts, fontsIn } from './fonts.ts'
import { whatIsWrong } from './kept.ts'
import { scriptOf, spotsOf } from './panel.ts'
import { fileFor } from './studio.ts'

const load = async (fonts: readonly Font[], media: readonly Media[]) => {
  const [save, engine, zip] = await Promise.all(
    [import('../render/save.ts'), import('./engine.ts'), import('../store/zip.ts')])
  // The check before saving needs them in the page too, not only in the worker.
  const gone = await fetchFonts(fonts)
  if (gone.some(isBuiltIn)) throw new Error("a font didn't load")
  const here = fonts.filter((one) => !gone.includes(one))
  return { ...save, openMusic: engine.openMusic, safeName: zip.safeName, font: await engine.fontBytes(),
    fonts: new Map(await Promise.all(here.map(async (one) =>
      [one, { name: fontName(one, media), bytes: isBuiltIn(one) ? await engine.fontBytes(one)
        : await (await fileFor(media.find(({ id }) => id === one)!))!.arrayBuffer() }] as const))) }
}
export type Tools = Awaited<ReturnType<typeof load>>
export type Ready = { tools: Tools; request: SaveRequest; check: SaveCheck; name: string }

/** A part of the editor didn't come. */
export class NotLoaded extends Error {}

export async function prepare(from: Project, of: Clip): Promise<Ready> {
  const tools = await load(fontsIn([of]), from.media).catch((error: unknown) => {
    console.warn(error)
    throw new NotLoaded()
  })
  const used = new Set<Id>([...of.parts.map((one) => one.mediaId),
    ...[...of.parts.flatMap((one) => one.effects), ...of.finish]
      .flatMap((one) => 'mediaId' in one ? [one.mediaId] : [])])
  const [recordings, logos, music] = [new Map<Id, Blob>(), new Map<Id, Blob>(),
    new Map<Id, Music>()]
  await Promise.all(from.media.filter((one) => used.has(one.id)).map(async (media) => {
    const found = media.kind === 'recording' ? await fileFor(media).catch(() => undefined)
      : await openExtra(media, tools.openMusic)
    if (!found) return
    if (!(found instanceof Blob)) music.set(media.id, found)
    else (media.kind === 'recording' ? recordings : logos).set(media.id, found)
  }))
  const request: SaveRequest = { project: from, clipId: of.id, files: { recordings, logos, music },
    font: tools.font, fonts: tools.fonts, target: null }
  // "Clip 1" alone says little in a folder.
  const name = tools.safeName(/^Clip \d+$/.test(of.name) ? `${from.name} ${of.name}` : of.name)
  return { tools, request, check: await tools.checkSave(request), name }
}

/** What has to be put right, and where. */
export type Obstacle = { text: string; link?: string; at?: NonNullable<ScriptProblem['at']>
  /** The way out: another recording, or the zip. */
  way?: 'recording' | 'zip' }

export function obstacles(problems: readonly SaveProblem[], from: Project, of: Clip,
  inWords: Tools['problemInWords']): Obstacle[] {
  const isMusic = (id: Id) => from.media.some((one) => one.id === id && one.kind === 'music')
  const files = from.media.filter(({ id }) => problems.some((one) =>
    one.type === 'logo' && one.mediaId === id || one.type === 'sound' && one.mediaId === id && isMusic(id)))
  const spots = spotsOf([of], files)
  const script = scriptOf(from, of.id)
  const about = problems.flatMap((one): Obstacle[] => {
    const text = inWords(one, from)
    switch (one.type) {
      case 'logo': return []
      case 'sound': return isMusic(one.mediaId) ? [] : [{ text, way: 'zip' }]
      case 'recording': return [{ text, way: 'recording' }]
      case 'caption': {
        const partId = of.parts.find((part) => part.effects.some(({ id }) => id === one.id))?.id
        const at = { ...(partId && { partId }), effectId: one.id }
        return [{ text: whyNoScript(of, new ScriptProblem(one.message, at)), at, link: 'Show this text' }]
      }
      case 'clip': {
        const at = script instanceof ScriptProblem ? script.at : undefined
        return [{ text, ...(at && { at, link: `Show this ${kindAt(of, at)}` }) }]
      }
      case 'too-long': case 'too-big': case 'picture-encoder': return [{ text, way: 'zip' }]
      default: return [{ text }]
    }
  })
  return [...(files.length ? [{ text: whatIsWrong(files),
    ...(spots[0] && { at: spots[0].at, link: spots.length === 1 ? 'Show it' : 'Show the first' }) }] : []), ...about]
}
