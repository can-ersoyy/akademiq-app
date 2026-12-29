/** Puts JPEG pictures into one PDF, a page for each, so that they can be attached to a chat as a single file. The pictures stay as they are. */
export function picturesPdf(jpegs: string[]): Blob {
  const enc = new TextEncoder(), parts: Uint8Array<ArrayBuffer>[] = [], places: number[] = []
  let at = 0
  const add = (x: string | Uint8Array<ArrayBuffer>) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); at += b.length }
  const object = (n: number, ...body: (string | Uint8Array<ArrayBuffer>)[]) => { places[n] = at; add(`${n} 0 obj\n`); body.forEach(add); add('\nendobj\n') }
  add('%PDF-1.4\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Count ${jpegs.length} /Kids [${jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`)
  jpegs.forEach((s, i) => {
    let data: Uint8Array<ArrayBuffer>, width: number, height: number, gray: boolean
    try {
      data = Uint8Array.from(atob(s), c => c.charCodeAt(0))
      ;({ width, height, gray } = sizeOf(data))
    } catch (e) {
      throw new Error(`image ${i + 1}: ${(e as Error).message}`)
    }
    const n = 3 + i * 3, w = 595, h = Math.round((w * height) / width), draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`)
    object(n + 1, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /Device${gray ? 'Gray' : 'RGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream')
    object(n + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
  })
  const start = at
  add(`xref\n0 ${places.length}\n0000000000 65535 f \n${places.slice(1).map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${places.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}
/** Width and height stand in the frame header of a JPEG. */
export function sizeOf(b: Uint8Array): { width: number; height: number; gray: boolean } {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue }
    const m = b[i + 1]
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: b[i + 5] * 256 + b[i + 6], width: b[i + 7] * 256 + b[i + 8], gray: b[i + 9] === 1 }
    if (m === 0xff) i++; else if (m === 1 || (m >= 0xd0 && m <= 0xd9)) i += 2; else i += 2 + b[i + 2] * 256 + b[i + 3]
  }
  throw new Error('no JPEG frame header found')
}
