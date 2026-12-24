// Copies the PDF fonts and decoders next to the app, so that every PDF also renders offline.
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('public/pdfjs', { recursive: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true })

// Python for notebooks. The version is part of the address, so that a browser can keep the files for good.
import { readFileSync, rmSync } from 'node:fs'
const { version } = JSON.parse(readFileSync('node_modules/pyodide/package.json', 'utf8'))
rmSync('public/py', { recursive: true, force: true }); mkdirSync(`public/py/${version}`, { recursive: true })
for (const f of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) cpSync(`node_modules/pyodide/${f}`, `public/py/${version}/${f}`)

// The Chrome extension for Moodle, as a download in the app.
await import('./scripts/pack-extension.mjs')
