// Packs the Chrome extension for the download in the app. Fixed dates, so that the same files always make the same zip.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'

const from = join(import.meta.dirname, '../extension'), to = join(import.meta.dirname, '../public/akademiq-moodle-extension.zip')
const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, useCompressionStream: false, extendedTimestamp: false, lastModDate: new Date(2026, 0, 1) })
for (const f of readdirSync(from).sort()) await zip.add(f, new Uint8ArrayReader(new Uint8Array(readFileSync(join(from, f)))))
writeFileSync(to, await zip.close())
