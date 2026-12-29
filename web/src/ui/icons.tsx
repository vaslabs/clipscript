const paths = {
  play: <path d="M4 2.5v11l9-5.5z" fill="currentColor" />,
  pause: <path d="M5 3v10M11 3v10" stroke-width="3" />,
  prev: <path d="M4 3v10M12 3.5 7 8l5 4.5" />,
  next: <path d="M12 3v10M4 3.5 9 8l-5 4.5" />,
  undo: <path d="M5.5 3 2.5 6l3 3M3 6h6.5a3.5 3.5 0 0 1 0 7H7" />,
  redo: <path d="m10.5 3 3 3-3 3M13 6H6.5a3.5 3.5 0 0 0 0 7H9" />,
  up: <path d="M8 13V3M4 7l4-4 4 4" />,
  down: <path d="M8 3v10M4 9l4 4 4-4" />,
  remove: <path d="M4 4l8 8M12 4l-8 8" />,
  more: <path d="m4 6 4 4 4-4" />,
  ok: <path d="m3 8.5 3.500 3.500L13 4.500" />,
  warn: <path d="M8 2 1.500 13.500h13zM8 6.500V10M8 12v.1" />,
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 16 16" aria-hidden="true">{paths[name]}</svg>
}
