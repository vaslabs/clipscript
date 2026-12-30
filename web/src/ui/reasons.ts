import type { Reason } from './player.ts'

/** Why a file can't be opened, in a line. The open project stays, so this is only a message. */
export function refusal(name: string, reason: Reason): string {
  switch (reason) {
    case 'empty': return `${name} is empty.`
    case 'damaged': return `${name} is damaged or cut off.`
    case 'not-a-video': return `${name} isn't a video.`
    case 'picture-format':
    case 'player':
      return `This browser can't play ${name}. Open it from All projects to see how to convert it.`
  }
}
