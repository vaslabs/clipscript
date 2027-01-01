/** Opens the music and logos that a project uses, and notes which ones can't be read. */
import type { Media } from '../model/project.ts'
import { fetchFont } from './fonts.ts'
import { broken } from './kept.ts'
import { fileFor } from './studio.ts'

type OpenMusic = typeof import('./engine.ts').openMusic
export type Music = Awaited<ReturnType<OpenMusic>>

/** Null if there is no such file here, or it can't be used. */
export async function openExtra(media: Media, openMusic: OpenMusic): Promise<Blob | Music | null> {
  const file = await fileFor(media).catch(() => undefined)
  if (!file) return null
  if (media.kind === 'font') return await fetchFont(media.id) ? file : null
  try {
    if (media.kind === 'music') return await openMusic(file)
    const image = await createImageBitmap(file)
    image.close()
    return file
  } catch (error) {
    console.warn(error)
    broken.value = new Set([...broken.value, media.id])
    return null
  }
}
