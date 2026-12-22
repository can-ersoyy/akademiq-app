// Prints how a real Moodle zip is sorted, matched and split.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { classify, bestSheet, sheetByFolder } from '../src/lib/classify'
import { readText } from '../src/lib/pdftext'
import { findBands, splitProblems, matchMarker } from '../src/lib/split'
const root = process.argv[2]
const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
const files: any[] = []
for (const p of walk(root)) {
  const path = relative(root, p).normalize('NFC'); if (path === 'index.html') continue
  const isPdf = path.endsWith('.pdf')
  let g = classify(path, isPdf); let doc: any
  if (isPdf && (!g.sure || ['exercise', 'exam', 'solution', 'hint'].includes(g.category))) {
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(p)), verbosity: 0 }).promise
    doc = await readText(pdf, g.sure ? 400 : 2)
    if (!g.sure) g = classify(path, true, { landscape: doc.landscape, text: doc.lines.slice(0, 12).map((l: any) => l.text).join(' ') })
  }
  const parts = path.split('/'); const name = parts.pop()!
  files.push({ id: path, name, folder: parts.join('/'), category: g.category, sure: g.sure, doc })
}
const sheets = files.filter(f => f.category === 'exercise' || f.category === 'exam')
for (const f of files) if (f.doc) { f.bands = findBands(f.doc); f.markers = splitProblems(f.doc, f.bands) }
for (const f of files) if (['solution', 'hint', 'supplement'].includes(f.category)) f.forId = bestSheet(f, sheets, f.category)?.id ?? (f.category === 'supplement' ? sheetByFolder(f.folder, sheets) : undefined)
for (const f of files.filter(f => !sheets.includes(f))) console.log(f.category.padEnd(10), f.sure ? ' ' : '?', f.id, f.forId ? ' => ' + f.forId.split('/').pop() : ['solution', 'hint'].includes(f.category) ? ' => NONE' : '')
console.log('-----')
for (const s of sheets) {
  const real = s.markers.filter((m: any) => !m.skip)
  const sum = real.reduce((a: number, m: any) => a + (m.points ?? 0), 0)
  console.log(s.category, s.id, `${real.length} problems`, sum ? sum + ' pts' : '')
  if (process.argv[3]) for (const m of real) console.log('     ', m.label, '|', m.title, '|', m.points, `p${m.page}@${m.y.toFixed(2)}`)
  for (const f of files.filter(f => f.forId === s.id && f.doc)) { const miss = real.filter((m: any) => matchMarker(m.label, s.markers, f.markers) < 0).map((m: any) => m.label); console.log('    ', f.category, f.name, miss.length ? 'MISSING ' + miss : 'all matched') }
}
