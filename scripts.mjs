// Copies the PDF fonts and decoders next to the app, so that every PDF also renders offline.
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('public/pdfjs', { recursive: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true })
