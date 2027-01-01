/** Where each table starts, by its name. */
function readTables(data: DataView): Map<string, number> {
  const tables = new Map<string, number>()
  for (let i = 0; i < data.getUint16(4); i++) {
    const at = 12 + 16 * i
    const start = data.getUint32(at + 8)
    if (start + data.getUint32(at + 12) > data.byteLength) throw new Error('a table goes past the end')
    tables.set(tagAt(data, at), start)
  }
  return tables
}

const tagAt = (data: DataView, at: number) =>
  String.fromCharCode(...[0, 1, 2, 3].map((i) => data.getUint8(at + i)))

/** Stops before going through more characters than there are, as a bad file can claim any number. */
function counter() {
  let total = 0
  return (first: number, last: number) => {
    total += Math.max(0, last - first + 1)
    if (total > 0x110000) throw new Error('too many characters')
  }
}

export const MAX_FONT = 20 * 2 ** 20

/**
 * Why captions can't use this font file, to follow its name, or null. `check_file` in
 * pipeline/fonts.py says the same about the same files.
 */
export function fontProblem(font: ArrayBuffer): string | null {
  if (font.byteLength > MAX_FONT) return 'is over 20 MB'
  const damaged = "is damaged or isn't a font"
  try {
    const data = new DataView(font)
    const kind = tagAt(data, 0)
    if (kind === 'wOFF' || kind === 'wOF2') return 'is a web font. Use a .ttf or .otf file'
    if (kind === 'ttcf') return 'holds several fonts. Use a file with one font'
    if (!['\0\x01\0\0', 'OTTO', 'true'].includes(kind)) return damaged
    const tables = readTables(data)
    // Browsers and Pillow would choose the weight and other settings differently.
    if (tables.has('fvar')) return 'is a variable font. Use a file with one weight, such as MyFont-Bold.ttf'
    // A browser would show these in their own colors, and Pillow wouldn't.
    if (['COLR', 'CBDT', 'sbix', 'SVG '].some((one) => tables.has(one)) || !tables.has('glyf') && !tables.has('CFF '))
      return 'has letters in color or as pictures. Captions need plain outlines'
    const complete = ['head', 'hhea', 'hmtx', 'maxp', 'cmap'].every((one) => tables.has(one))
    return complete && readCharacters(font).size ? null : damaged
  } catch { return damaged }
}

/**
 * Which characters a font file has, from its own table. The browser doesn't tell, and quietly
 * uses another font for the rest. `characters` in pipeline/fonts.py does the same.
 */
export function readCharacters(font: ArrayBuffer): ReadonlySet<number> {
  const data = new DataView(font)
  const starts = new Map<number, number>()
  const cmap = readTables(data).get('cmap')
  if (cmap === undefined) throw new Error('the font has no table of characters')
  for (let i = 0; i < data.getUint16(cmap + 2); i++) {
    const at = cmap + 4 + 8 * i
    const [platform, encoding] = [data.getUint16(at), data.getUint16(at + 2)]
    const start = cmap + data.getUint32(at + 4)
    if (platform === 0 || platform === 3 && (encoding === 1 || encoding === 10))
      starts.set(data.getUint16(start), start)
  }
  // Format 12 has all characters, format 4 only those up to U+FFFF.
  const [all, some] = [starts.get(12), starts.get(4)]
  if (all !== undefined) return format12(data, all)
  if (some !== undefined) return format4(data, some)
  throw new Error('the font has no table of characters that can be read')
}

function format12(data: DataView, start: number): Set<number> {
  const codes = new Set<number>()
  const count = counter()
  for (let i = 0; i < data.getUint32(start + 12); i++) {
    const at = start + 16 + 12 * i
    count(data.getUint32(at), data.getUint32(at + 4))
    // Glyph 0 stands for a missing character.
    const first = data.getUint32(at) + (data.getUint32(at + 8) ? 0 : 1)
    for (let code = first; code <= data.getUint32(at + 4); code++) codes.add(code)
  }
  return codes
}

function format4(data: DataView, start: number): Set<number> {
  const size = data.getUint16(start + 6)
  const [ends, firsts] = [start + 14, start + 16 + size]
  const [deltas, offsets] = [firsts + size, firsts + 2 * size]
  const codes = new Set<number>()
  const count = counter()
  for (let at = 0; at < size; at += 2) {
    const [last, first] = [data.getUint16(ends + at), data.getUint16(firsts + at)]
    count(first, last)
    const [delta, offset] = [data.getUint16(deltas + at), data.getUint16(offsets + at)]
    for (let code = first; code <= last && code !== 0xffff; code++) {
      const glyph = offset ? data.getUint16(offsets + at + offset + 2 * (code - first)) : code
      if (offset && !glyph) continue
      if ((glyph + delta) & 0xffff) codes.add(code)
    }
  }
  return codes
}
