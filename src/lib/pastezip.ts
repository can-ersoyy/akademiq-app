import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'
import type { Ask } from '../../worker/prompts'
import { PAGES_FILE, pastePrompt, PROMPT_FILE } from './paste'
import { picturesPdf } from './picpdf'

/** The task as files that every chatbot reads by itself: the prompt as text, and all pages in one PDF. The time in their names keeps those of an earlier task apart. */
export function taskFiles(ask: Ask, images: string[], now = new Date()): File[] {
  const at = `${now.getHours()}`.padStart(2, '0') + `${now.getMinutes()}`.padStart(2, '0') + `${now.getSeconds()}`.padStart(2, '0')
  return [new File([pastePrompt(ask, images.length, 'files')], PROMPT_FILE.replace('.', ` ${at}.`), { type: 'text/plain' }), ...(images.length ? [new File([picturesPdf(images)], PAGES_FILE.replace('.', ` ${at}.`), { type: 'application/pdf' })] : [])]
}
/** The whole task as one file for a chatbot: the prompt, and the pages if there are any. ChatGPT and Claude open it. Gemini takes it, but often sees nothing but its name. */
export async function taskZip(ask: Ask, images: string[]): Promise<Blob> {
  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  await zip.add(PROMPT_FILE, new TextReader(pastePrompt(ask, images.length, 'zip')))
  if (images.length) await zip.add(PAGES_FILE, new BlobReader(picturesPdf(images)))
  return zip.close()
}
