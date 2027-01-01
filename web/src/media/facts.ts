/** What music and pictures say about themselves, before they are added. */
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny'
import { EditError, type Media } from '../model/project.ts'
import { fontProblem, MAX_FONT } from '../render/characterTable.ts'

/** What people add to a project, apart from recordings. */
export type Extra = 'music' | 'image' | 'font'
type Facts = Pick<Media, 'duration' | 'hasAudio' | 'width' | 'height'>

async function musicFacts(file: File): Promise<Facts> {
  using input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  const track = await input.canRead() ? await input.getPrimaryAudioTrack() : null
  if (!track) throw new EditError(`No sound found in ${file.name}. Try an MP3 or WAV file.`)
  if (!await track.canDecode())
    throw new EditError(`This browser can't play ${file.name}. Try an MP3 or WAV file.`)
  return { duration: await track.computeDuration(), hasAudio: true }
}

async function pictureFacts(file: File): Promise<Facts> {
  const picture = await createImageBitmap(file).catch(() => null)
  // It would be shown for a moment only.
  if (!picture || file.type === 'image/gif')
    throw new EditError(`${file.name} can't be used as a logo. Try a PNG or JPG file.`)
  const { width, height } = picture
  picture.close()
  return { width, height }
}

async function fontFacts(file: File): Promise<Facts> {
  // Without reading all of a huge one first.
  const bytes = file.size > MAX_FONT ? null : await file.arrayBuffer()
  const problem = bytes ? fontProblem(bytes) : 'is over 20 MB'
  if (problem) throw new EditError(`${file.name} ${problem}.`)
  // Browsers are stricter than the command line about small faults.
  await new FontFace('A font to check', bytes!).load()
    .catch(() => { throw new EditError(`This browser can't use ${file.name}. Try another font.`) })
  return {}
}

/** Throws an EditError if the file can't be used. */
export async function factsOf(file: File, kind: Extra): Promise<Facts> {
  if (!file.size) throw new EditError(`${file.name} is empty.`)
  if (kind === 'font') return fontFacts(file)
  return kind === 'music' ? musicFacts(file) : pictureFacts(file)
}
