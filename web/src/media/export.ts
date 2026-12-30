import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  canEncodeAudio,
} from 'mediabunny'
import { type Recording, SOUND } from './source.ts'

const VIDEO_BITRATE = 12_000_000
const AUDIO_BITRATE = 192_000

/** Chrome on Linux and Firefox can't write AAC. The encoder is about 1 MB, so it loads only here. */
async function prepareAac() {
  const wanted = { numberOfChannels: SOUND.channels, sampleRate: SOUND.rate, bitrate: AUDIO_BITRATE }
  if (await canEncodeAudio('aac', wanted)) return
  const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
  registerAacEncoder()
}

type Shape = { firstFrame: number; frameCount: number; width: number; height: number }

/** Writes part of a recording as an MP4, fitted into the given size with black bars. */
export async function writeMp4(recording: Recording, shape: Shape): Promise<Blob> {
  const { firstFrame, frameCount, width, height } = shape
  const { fps } = recording
  await prepareAac()
  const sound = await recording.sound(firstFrame / fps, (firstFrame + frameCount) / fps)

  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error("this browser can't draw the video")
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const picture = new CanvasSource(canvas, { codec: 'avc', bitrate: VIDEO_BITRATE })
  const audio = new AudioBufferSource({ codec: 'aac', bitrate: AUDIO_BITRATE })
  output.addVideoTrack(picture, { frameRate: fps })
  output.addAudioTrack(audio)
  try {
    await output.start()
    await audio.add(sound)
    audio.close()
    let written = 0
    for await (const sample of recording.frames(firstFrame, frameCount)) {
      if (!sample) throw new Error(`frame ${firstFrame + written} is missing`)
      using frame = sample
      context.fillRect(0, 0, width, height)
      frame.drawWithFit(context, { fit: 'contain' })
      await picture.add(written / fps, 1 / fps)
      written++
    }
    picture.close()
    await output.finalize()
  } catch (error) {
    await output.cancel()
    throw error
  }
  return new Blob([target.buffer!], { type: 'video/mp4' })
}
