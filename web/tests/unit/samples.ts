import type { Clip, Effect, Media, Part, Project } from '../../src/model/project.ts'

/** Fixed ids and times, so that tests can compare whole projects. */
export const match: Media = {
  id: 'match', kind: 'recording', name: 'match.mkv', size: 5000, lastModified: 1,
  duration: 2796, width: 1920, height: 1080, fps: [60, 1], hasAudio: true,
}
export const track: Media = {
  id: 'track', kind: 'music', name: 'track.wav', size: 300, lastModified: 2, duration: 30,
  hasAudio: true,
}
export const badge: Media = {
  id: 'badge', kind: 'image', name: 'badge.png', size: 20, lastModified: 3, width: 64, height: 64,
}

/** Scripts hold its name in quotes. */
export const mine: Media = { id: 'mine', kind: 'font', name: 'Το "δικό" μου.ttf', size: 90, lastModified: 4 }

export function text(id: string, words: string, more: object = {}): Effect {
  return {
    id, type: 'text', words, position: 'bottom', animation: 'pop', size: 'default',
    color: '#ffffff', ...more,
  } as Effect
}

export function part(id: string, start: number, end: number, effects: Effect[] = []): Part {
  return { id, mediaId: 'match', start, end, effects }
}

export function projectWith(clips: Clip[], media: Media[] = [match, track, badge]): Project {
  return {
    format: 'clipscript-project', version: 1, id: 'project', name: 'Sunday match',
    createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
    // Copies, so that a test can change its project without changing the next one's.
    media: structuredClone(media), clips,
  }
}

/** The example in section 6 of the plan. */
export function goal(): Project {
  return projectWith([{
    id: 'goal', name: 'Goal',
    parts: [
      part('p1', 1869, 1874.9, [text('t1', 'Skill issue', {
        range: { start: 1873, end: 1874.5 }, animation: 'bounce', size: 'big', color: '#ffd400',
      })]),
      part('p2', 1872, 1874, [
        { id: 's1', type: 'slow', factor: 0.5 },
        { id: 'z1', type: 'zoom', amount: 2, position: 'right' },
      ]),
    ],
    finish: [
      { id: 'v1', type: 'vertical', fit: 'blur' },
      { id: 'm1', type: 'music', mediaId: 'track', volume: 0.5 },
      { id: 'f1', type: 'fade-out', length: 1 },
    ],
  }])
}
