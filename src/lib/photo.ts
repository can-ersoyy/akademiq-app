/** Turns a photo or picture into a one-page PDF, so that it can be used like any other sheet. */
export async function photoToPdf(blob: Blob): Promise<Blob> {
  const img = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  const f = Math.min(1, 2400 / Math.max(img.width, img.height)), w = Math.round(img.width * f), h = Math.round(img.height * f)
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  const c = cv.getContext('2d')!; c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.drawImage(img, 0, 0, w, h); img.close()
  const jpg = new Uint8Array(await (await new Promise<Blob>((ok, no) => cv.toBlob(b => (b ? ok(b) : no(new Error('picture'))), 'image/jpeg', 0.85))).arrayBuffer())
  const pw = 595, ph = Math.round((595 * h) / w), draw = `q ${pw} 0 0 ${ph} 0 0 cm /I Do Q`
  const parts: (string | Uint8Array)[] = [], at: number[] = []
  let size = 0
  const add = (...x: (string | Uint8Array)[]) => { for (const p of x) { parts.push(p); size += p.length } }
  const obj = (...x: (string | Uint8Array)[]) => { at.push(size); add(`${at.length} 0 obj\n`, ...x, '\nendobj\n') }
  add('%PDF-1.4\n')
  obj('<</Type/Catalog/Pages 2 0 R>>')
  obj('<</Type/Pages/Kids[3 0 R]/Count 1>>')
  obj(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${pw} ${ph}]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>`)
  obj(`<</Length ${draw.length}>>stream\n${draw}\nendstream`)
  obj(`<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`, jpg, '\nendstream')
  const xref = size
  add(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
