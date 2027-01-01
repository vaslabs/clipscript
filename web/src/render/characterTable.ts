/**
 * Which characters a font file has, from its own table. The browser doesn't tell, and quietly
 * uses another font for the rest. `characters` in pipeline/fonts.py does the same.
 */
export function readCharacters(font: ArrayBuffer): ReadonlySet<number> {
  const data = new DataView(font)
  const starts = new Map<number, number>()
  const CMAP = 0x636d6170
  let cmap = -1
  for (let i = 0; i < data.getUint16(4); i++)
    if (data.getUint32(12 + 16 * i) === CMAP) cmap = data.getUint32(12 + 16 * i + 8)
  if (cmap < 0) throw new Error('the font has no table of characters')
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
  for (let i = 0; i < data.getUint32(start + 12); i++) {
    const at = start + 16 + 12 * i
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
  for (let at = 0; at < size; at += 2) {
    const [last, first] = [data.getUint16(ends + at), data.getUint16(firsts + at)]
    const [delta, offset] = [data.getUint16(deltas + at), data.getUint16(offsets + at)]
    for (let code = first; code <= last && code !== 0xffff; code++) {
      const glyph = offset ? data.getUint16(offsets + at + offset + 2 * (code - first)) : code
      if (offset && !glyph) continue
      if ((glyph + delta) & 0xffff) codes.add(code)
    }
  }
  return codes
}
