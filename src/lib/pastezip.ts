import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'
import type { Ask } from '../../worker/prompts'
import { PAGES_FILE, pastePrompt, PROMPT_FILE } from './paste'
import { picturesPdf } from './picpdf'

/** The whole task as one file for a chatbot: the prompt, and the pages if there are any. Gemini opens a ZIP with up to 10 files, so all pages are in one PDF. */
export async function taskZip(ask: Ask, images: string[]): Promise<Blob> {
  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  await zip.add(PROMPT_FILE, new TextReader(pastePrompt(ask, images.length, true)))
  if (images.length) await zip.add(PAGES_FILE, new BlobReader(picturesPdf(images)))
  return zip.close()
}
