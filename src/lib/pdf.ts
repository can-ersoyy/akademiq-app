import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { openFile } from './sync'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const base = import.meta.env.BASE_URL + 'pdfjs/'
export type Pdf = pdfjs.PDFDocumentProxy

export async function loadPdf(blob: Blob): Promise<Pdf> {
  return pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0, isEvalSupported: false,
    cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
  } as Parameters<typeof pdfjs.getDocument>[0]).promise
}

const open = new Map<string, Promise<Pdf>>()
/** Opens a PDF by its content hash and keeps the last few in memory. */
export function pdfOf(sha: string): Promise<Pdf> {
  let p = open.get(sha)
  if (p) open.delete(sha)
  else { p = openFile(sha).then(loadPdf); p.catch(() => open.delete(sha)) }
  open.set(sha, p)
  if (open.size > 5) { const [old, doc] = open.entries().next().value!; open.delete(old); setTimeout(() => void doc.then(d => d.loadingTask.destroy()).catch(() => {}), 4000) }
  return p
}
