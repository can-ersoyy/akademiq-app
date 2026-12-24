import type { FileRec, NotebookCell, NotebookRec } from './types'

/** A notebook (.ipynb) and what its cells need from the course. Running it is the work of notebook.worker.ts. */
export type Bundle = Record<string, string>
export type Control = { name: string; label: string; kind: 'int' | 'float' | 'log' | 'choice' | 'bool' | 'text'; value: number | string | boolean; min?: number; max?: number; step?: number; base?: number; options?: string[] }
export type Out =
  | { kind: 'stream'; name: string; text: string }
  | { kind: 'data'; data: Bundle; width?: number }
  | { kind: 'error'; name: string; text: string; trace: string }
  | { kind: 'interact'; key: string; controls: Control[]; out: Out[] }
export interface Cell { code: boolean; text: string; outputs: Out[]; pictures: Bundle }
export interface Notebook { cells: Cell[]; python: boolean; /** The AI that wrote it. */ model?: string; /** Written for Google Colab. */ colab?: boolean }

const join = (s: unknown) => (Array.isArray(s) ? s.join('') : String(s ?? ''))
/** Colours of a terminal. */
export const noColours = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '')

function output(o: any): Out | null {
  if (o.output_type === 'stream') return { kind: 'stream', name: o.name ?? 'stdout', text: join(o.text) }
  if (o.output_type === 'error') return { kind: 'error', name: String(o.ename ?? 'Error'), text: String(o.evalue ?? ''), trace: noColours((o.traceback ?? []).join('\n')) }
  if (!o.data) return null
  const data: Bundle = {}
  for (const [k, v] of Object.entries(o.data)) if (/^(text\/|image\/)/.test(k)) data[k] = k.startsWith('image/') && k !== 'image/svg+xml' ? join(v).replace(/\s/g, '') : join(v)
  // A control that Jupyter drew. Its text says nothing.
  if (Object.keys(o.data).some(k => k.includes('widget-view'))) return null
  return Object.keys(data).length ? { kind: 'data', data } : null
}
export function readNotebook(text: string): Notebook | null {
  let nb: any
  try { nb = JSON.parse(text) } catch { return null }
  const cells = nb?.cells ?? nb?.worksheets?.[0]?.cells
  if (!Array.isArray(cells)) return null
  const lang = String(nb.metadata?.kernelspec?.language ?? nb.metadata?.language_info?.name ?? nb.metadata?.kernelspec?.name ?? 'python')
  const model = nb.metadata?.akademiq?.model
  return { ...(typeof model === 'string' ? { model } : {}), ...(nb.metadata?.akademiq?.colab === true ? { colab: true } : {}), python: /python|pyolite|conda|^\.?venv|ipykernel/i.test(lang), cells: cells.map((c: any) => {
    const pictures: Bundle = {}
    for (const [name, d] of Object.entries((c.attachments ?? {}) as Record<string, Bundle>)) { const [mime, b] = Object.entries(d)[0] ?? []; if (mime && /^image\/(png|jpe?g|gif|webp)$/.test(mime)) pictures[name] = `data:${mime};base64,${join(b).replace(/\s/g, '')}` }
    const code = c.cell_type === 'code'
    return { code, text: join(c.source ?? c.input), outputs: code ? (c.outputs ?? []).map(output).filter(Boolean) : [], pictures }
  }) }
}

export type Cells = Record<string, NotebookCell>
/** A cell as it is shown: from the file, with what the person changed, or added by them. */
export interface Block { key: string; code: boolean; text: string; /** The text in the file. null: the person added this cell. */ original: string | null; changed: boolean; place: number; outputs: Out[]; pictures: Bundle }

/** Joins changes to cells. The later text and the later place of each cell count. At the same time, `now` wins. */
export function joinCells(old: Cells, now: Cells): Cells {
  const out = { ...old }
  for (const [k, n] of Object.entries(now)) {
    const o = out[k]
    if (!o) { out[k] = n; continue }
    const t = n.at >= o.at ? n : o, p = (n.moved ?? 0) >= (o.moved ?? 0) ? n : o, added = n.added ?? o.added
    out[k] = { text: t.text, at: t.at, ...(added ? { added } : {}), ...(p.moved ? { place: p.place, moved: p.moved, ...(p.gone ? { gone: true } : {}) } : {}) }
  }
  return out
}
export const addedOnly = (cells: Cells): Cells => Object.fromEntries(Object.entries(cells).filter(([, c]) => c.added))
/** The changes that fit this version of the file. Cells that the person added fit every version. */
export const cellsFor = (rec: NotebookRec | undefined, sha: string): Cells => (!rec ? {} : rec.sha === sha ? rec.cells : addedOnly(rec.cells))

/** All cells in their order. */
export function blocksOf(nb: Notebook, cells: Cells): Block[] {
  const list: Block[] = nb.cells.flatMap((c, i) => {
    const m = cells[i]
    return m?.gone ? [] : [{ key: String(i), code: c.code, text: m?.text ?? c.text, original: c.text, changed: m?.text != null, place: m?.moved ? m.place ?? i : i, outputs: c.outputs, pictures: c.pictures }]
  })
  for (const [key, c] of Object.entries(cells)) if (c.added && !c.gone) list.push({ key, code: c.added === 'code', text: c.text ?? '', original: null, changed: true, place: c.place ?? 1e9, outputs: [], pictures: {} })
  // Two devices can choose the same place. The key then decides, so that both show the same order.
  return list.sort((a, b) => a.place - b.place || (a.key < b.key ? -1 : 1))
}

// Each change is a set of cells for `joinCells`. A device whose clock is behind must still be able to change what is there.
const later = (now: number, was?: number) => Math.max(now, (was ?? 0) + 1)
const put = (cells: Cells, key: string, place: number, now: number, gone?: boolean): Cells => ({ [key]: { text: null, at: 0, place, moved: later(now, cells[key]?.moved), ...(gone ? { gone } : {}) } })
/** Puts a cell before the one with this index. Between two places there is not room for ever, so sometimes all get new ones. */
function placeAt(blocks: Block[], cells: Cells, key: string, index: number, now: number): Cells {
  const a = blocks[index - 1]?.place, b = blocks[index]?.place, at = a === undefined ? (b === undefined ? 0 : b - 1) : b === undefined ? a + 1 : (a + b) / 2
  if ((a === undefined || a < at) && (b === undefined || at < b)) return put(cells, key, at, now)
  const keys = blocks.map(x => x.key); keys.splice(index, 0, key)
  return Object.assign({}, ...keys.map((k, i) => put(cells, k, i, now)))
}
export function writeBlock(cells: Cells, block: Block, text: string, now = Date.now()): Cells {
  return { [block.key]: { text: text === block.original ? null : text, at: later(now, cells[block.key]?.at) } }
}
/** `index` is where it will stand. */
export function addBlock(blocks: Block[], cells: Cells, index: number, kind: 'code' | 'text', key: string, now = Date.now()): Cells {
  const placed = placeAt(blocks, cells, key, index, now)
  return { ...placed, [key]: { ...placed[key], text: '', at: now, added: kind } }
}
export function moveBlock(blocks: Block[], cells: Cells, key: string, by: 1 | -1, now = Date.now()): Cells {
  const i = blocks.findIndex(b => b.key === key), to = i + by
  return i < 0 || to < 0 || to >= blocks.length ? {} : placeAt(blocks.filter(b => b.key !== key), cells, key, to, now)
}
/** Its text stays in the record, so that it can come back. */
export const removeBlock = (cells: Cells, block: Block, now = Date.now()): Cells => put(cells, block.key, block.place, now, true)
export const restoreBlock = (cells: Cells, block: Block, now = Date.now()): Cells => put(cells, block.key, block.place, now)

/** The notebook with the cells as the person has them, to save it as a file. */
export function withBlocks(text: string, blocks: Block[]): string {
  const nb = JSON.parse(text), home = nb.cells ? nb : nb.worksheets[0], old = home.cells, field = nb.cells ? 'source' : 'input', ids = nb.nbformat > 4 || (nb.nbformat === 4 && nb.nbformat_minor >= 5)
  home.cells = blocks.map(b => {
    const code = b.code, was = b.original === null ? { cell_type: code ? 'code' : 'markdown', ...(ids ? { id: b.key } : {}), metadata: {} } : old[Number(b.key)]
    return b.changed ? { ...was, [code ? field : 'source']: b.text ? b.text.split(/(?<=\n)/) : [], ...(code ? { outputs: [], [nb.cells ? 'execution_count' : 'prompt_number']: null } : {}) } : was
  })
  return JSON.stringify(nb, null, 1)
}
/** The notebook with other texts in some of its cells. */
export const withTexts = (text: string, mine: Map<number, string>): string => withBlocks(text, blocksOf(readNotebook(text)!, Object.fromEntries([...mine].map(([i, t]) => [i, { text: t, at: 0 }]))))
/** Cells of a new notebook, and the AI that wrote them. */
export interface Made { cells: { code: boolean; text: string }[]; model: string; colab?: boolean }
/** A notebook with one empty cell, or with what an AI wrote. `id` makes the file one of its own: files with the same content are stored only once. */
export const emptyNotebook = (id: string, made?: Made) => JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' }, language_info: { name: 'python' }, akademiq: { id, ...(made ? { model: made.model, ...(made.colab ? { colab: true } : {}) } : {}) } }, cells: (made?.cells ?? [{ code: true, text: '' }]).map((c, i) => ({ cell_type: c.code ? 'code' : 'markdown', id: i ? `cell-${i}` : 'start', metadata: {}, ...(c.code ? { execution_count: null, outputs: [] } : {}), source: c.text ? c.text.split(/(?<=\n)/) : [] })) })

/** Text and pictures of a Markdown cell, in their order. */
export function markdown(text: string): ({ text: string } | { alt: string; src: string })[] {
  const out: ({ text: string } | { alt: string; src: string })[] = []
  let at = 0
  for (const m of text.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    out.push({ text: text.slice(at, m.index) }); at = m.index + m[0].length
    let src = m[2] ?? m[3]
    try { src = decodeURIComponent(src) } catch { /* a lone % */ }
    out.push({ alt: m[1] || (/\balt\s*=\s*["']([^"']*)/i.exec(m[0])?.[1] ?? ''), src })
  }
  out.push({ text: text.slice(at) })
  return out.filter(p => 'src' in p || p.text.trim())
}

const dirOf = (path: string) => path.split('/').slice(0, -1).join('/')
const parts = (path: string) => path.replace(/\\/g, '/').split('/').filter(p => p && p !== '.' && p !== '..')
const alike = (a: string[], b: string[]) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n }
const near = (a: string, b: string) => { const x = a.split('/'), y = b.split('/'); let n = 0; while (n < x.length && x[n] === y[n]) n++; return n }

/** The file of the course that a notebook means by a path. The folders of a Moodle course are seldom those of the lecturer, so names count most. */
export function fileAt(asked: string, from: string, files: FileRec[]): FileRec | undefined {
  const want = parts(asked), name = want.at(-1)
  if (!name) return undefined
  return files.filter(f => f.path.split('/').at(-1) === name)
    .map(f => ({ f, a: alike(want, f.path.split('/')), n: near(dirOf(f.path), dirOf(from)) })).sort((x, y) => y.a - x.a || y.n - x.n)[0]?.f
}

const TEXT = /(?<![\w])[rbfuRBFU]{0,2}(["'])((?:\\.|(?!\1)[^\\\n])*)\1/g
/** The files that a cell reads or imports, as far as its text shows. Only those are loaded. */
export function filesFor(code: string, from: string, files: FileRec[]): FileRec[] {
  const out = new Set<FileRec>(), here = dirOf(from), strings = [...code.matchAll(TEXT)].map(m => m[2])
  // A folder and a name are often put together in the code: "./eqtl/" + "genotype.txt".
  const folders = strings.filter(s => /\/$/.test(s))
  for (const s of strings) {
    if (/^\w+:\/\//.test(s) || s.length > 300) continue
    if (/[*?]/.test(s)) {
      const p = parts(s), re = new RegExp(`(^|/)${p.map(x => x.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '[^/]*').replace(/\?/g, '[^/]')).join('/')}$`)
      if (/\w/.test(p.at(-1) ?? '')) { const hits = files.filter(f => re.test(f.path)), best = Math.max(...hits.map(f => near(dirOf(f.path), here))); for (const f of hits) if (near(dirOf(f.path), here) === best) out.add(f) }
    } else if (/\.\w{1,8}$/.test(s)) {
      const f = [...folders.map(d => d + s), s].map(p => fileAt(p, from, files)).filter(f => !!f).sort((a, b) => Math.max(...[...folders, ''].map(d => alike(parts(d + s), b.path.split('/')))) - Math.max(...[...folders, ''].map(d => alike(parts(d + s), a.path.split('/')))))[0]
      if (f) out.add(f)
    }
  }
  for (const m of code.matchAll(/^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import|import[ \t]+([^\n#]+))/gm))
    for (const name of m[1] ? [m[1]] : m[2].split(',').map(x => x.trim().split(/\s/)[0])) {
      const top = name.split('.').find(Boolean)
      if (!top) continue
      for (const f of files) if (f.path === (here ? here + '/' : '') + top + '.py' || (f.path.startsWith((here ? here + '/' : '') + top + '/') && f.path.endsWith('.py'))) out.add(f)
    }
  return [...out]
}

/** What was printed in many small steps becomes one text. */
export function addOut(list: Out[], o: Out): Out[] {
  const last = list.at(-1)
  return o.kind === 'stream' && last?.kind === 'stream' && last.name === o.name ? [...list.slice(0, -1), { ...last, text: last.text + o.text }] : [...list, o]
}

const WORDS = 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'
const TOKEN = new RegExp(`(#[^\\n]*)|([rbfuRBFU]{0,2}(?:"""[\\s\\S]*?(?:"""|$)|'''[\\s\\S]*?(?:'''|$)|"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?))|\\b(${WORDS.split(' ').join('|')})\\b|\\b(\\d[\\w.]*)|([A-Za-z_]\\w*)|(@\\w+)`, 'g')
/** Python code in coloured pieces. */
export function colours(code: string): { kind: '' | 'note' | 'str' | 'word' | 'num' | 'name'; text: string }[] {
  const out: ReturnType<typeof colours> = []
  let at = 0
  for (const m of code.matchAll(TOKEN)) {
    if (m[5] && code[m.index + m[0].length] !== '(') continue
    if (m.index > at) out.push({ kind: '', text: code.slice(at, m.index) })
    out.push({ kind: m[1] ? 'note' : m[2] ? 'str' : m[3] ? 'word' : m[4] ? 'num' : 'name', text: m[0] }); at = m.index + m[0].length
  }
  if (at < code.length) out.push({ kind: '', text: code.slice(at) })
  return out
}

export interface Item { text: string; kind: string }
export interface Suggestions { items: Item[]; /** How many letters of it are written already. */ typed: number }
export interface Signature { name: string; params: string[]; at: number | null; about: string }
export interface Mistake { line: number; text: string }

const BUILTINS = 'abs all any bool dict dir enumerate filter float format help input int isinstance len list map max min next object open pow print range repr reversed round set sorted str sum super tuple type zip Exception ValueError TypeError KeyError IndexError'.split(' ')
const WHOLE = /^[a-z]{0,2}(?:"""[\s\S]*"""|'''[\s\S]*'''|"(?!"")(?:\\.|[^"\\])*"|'(?!'')(?:\\.|[^'\\])*')$/i
/** Where help makes sense: not in a comment or a text. */
export function inCode(code: string, at: number): boolean {
  const last = colours(code.slice(0, at)).at(-1)
  return last?.kind !== 'note' && (last?.kind !== 'str' || WHOLE.test(last.text))
}
export const wordAt = (code: string, at: number) => /[A-Za-z_]\w*$/.exec(code.slice(0, at))?.[0] ?? ''
/** Suggestions without Python: its own words and the names in this notebook. */
export function simple(code: string, at: number, all: string[]): Suggestions | null {
  const word = wordAt(code, at)
  if (word.length < 2 || code[at - word.length - 1] === '.') return null
  const count = new Map<string, number>()
  for (const c of all) for (const p of colours(c)) if (p.kind === '' || p.kind === 'name') for (const m of p.text.matchAll(/[A-Za-z_]\w{2,}/g)) count.set(m[0], (count.get(m[0]) ?? 0) + 1)
  // The word that is being written is in the text itself.
  if ((count.get(word) ?? 0) <= 1) count.delete(word)
  const names = [...count.keys()].sort((a, b) => a.localeCompare(b)).map(text => ({ text, kind: 'name' }))
  const own = [...WORDS.split(' ').map(text => ({ text, kind: 'keyword' })), ...BUILTINS.map(text => ({ text, kind: 'function' }))]
  const items = [...new Map([...own, ...names].map(i => [i.text, i])).values()].filter(i => i.text.startsWith(word))
  return items.length ? { items: items.slice(0, 30), typed: word.length } : null
}
