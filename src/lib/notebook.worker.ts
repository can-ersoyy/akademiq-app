import './notebook.guard'
import type { PyodideInterface } from 'pyodide'
import kernel from './kernel.py?raw'

// Python itself comes from akademiq, its packages from the public server of the Pyodide project.
declare const __PYODIDE__: string
export type Ask = { do: 'run'; id: string; code: string; /** Code of helpers, for the packages that they need. */ also?: string } | { do: 'files'; files: { path: string; data: ArrayBuffer }[] } | { do: 'start'; folder: string } | { do: 'help'; ask: number; what: 'suggest' | 'signature' | 'mistake'; code: string; before: string; line: number; column: number } | { do: 'call'; key: string; values: Record<string, unknown> }
export type Tell = { state: string } | { id: string; out: string } | { id: string; done: boolean } | { called: string } | { help: number; answer: string } | { broken: string }
const say = (m: Tell) => (self as unknown as Worker).postMessage(m)

/** Packages in plain Python that Pyodide does not bring along. */
const PLAIN: Record<string, string> = { seaborn: 'seaborn', plotnine: 'plotnine', control: 'control', beartype: 'beartype', jaxtyping: 'jaxtyping', palmerpenguins: 'palmerpenguins', tabulate: 'tabulate', mlxtend: 'mlxtend', gapminder: 'gapminder' }

let py: PyodideInterface, now = ''
const owner = new Map<string, string>()
const kernelFn = (name: string) => py.globals.get('__kernel').get(name)

async function start(folder: string) {
  say({ state: 'Loading Python' })
  const base = new URL(`/py/${__PYODIDE__}/`, self.location.origin).href
  const { loadPyodide } = await import(/* @vite-ignore */ base + 'pyodide.mjs') as typeof import('pyodide')
  py = await loadPyodide({ indexURL: base, packageBaseUrl: `https://cdn.jsdelivr.net/pyodide/v${__PYODIDE__}/full/`, env: { HOME: '/course', TZ: Intl.DateTimeFormat().resolvedOptions().timeZone } })
  py.globals.set('__source', kernel)
  py.runPython(`__kernel = {'__name__': 'kernel'}\nexec(compile(__source, '<exec>', 'exec'), __kernel)\ndel __source`)
  py.globals.get('__kernel').set('SEND', (m: string) => { const o = JSON.parse(m); if (o.kind === 'interact') owner.set(o.key, now); say({ id: now, out: m }) })
  kernelFn('go_to')('/course' + (folder && '/' + folder))
  say({ state: '' })
}

const note = (id: string, text: string) => say({ id, out: JSON.stringify({ kind: 'stream', name: 'note', data: text + '\n' }) })
/** Gets the packages that a cell needs. */
async function prepare(id: string, code: string) {
  const need = JSON.parse(kernelFn('imports')(code)) as { missing: string[]; packages: string[]; no: string }
  if (need.no) note(id, `${need.no} does not run in the browser. Use “Save file” and open the notebook in Colab or Jupyter for this cell.`)
  const names = [...new Set([...need.missing, ...need.packages.map(p => p.split(/[=<>[]/)[0])])]
  if (!names.length) return
  const known = py.lockfile.packages as unknown as Record<string, { imports: string[] }>
  const fromPyodide = names.map(n => Object.keys(known).find(k => k === n.toLowerCase().replace(/_/g, '-') || known[k].imports?.includes(n)) ?? '').filter(Boolean)
  const plain = names.filter(n => PLAIN[n]).map(n => PLAIN[n])
  const quiet = { messageCallback: () => {}, errorCallback: (m: string) => console.warn('akademiq notebook', m) }
  const extra = /https?:\/\/|urllib|requests|fetch_/.test(code) ? ['pyodide-http'] : []
  if (fromPyodide.length || extra.length) { if (fromPyodide.length) say({ state: `Loading ${fromPyodide.join(', ')}` }); await py.loadPackage([...fromPyodide, ...extra], quiet) }
  if (extra.length) py.runPython('import pyodide_http; pyodide_http.patch_all()')
  if (plain.length) {
    say({ state: `Loading ${plain.join(', ')}` }); await py.loadPackage('micropip', quiet)
    try { await py.pyimport('micropip').install(plain) } catch (e) { note(id, `${plain.join(', ')} could not be loaded. Check your connection and try again.`); console.warn('akademiq notebook', e) }
  }
  say({ state: '' })
}

let jedi: Promise<boolean> | null = null
/** Suggestions need a package of their own. It is only loaded once someone writes. */
const helper = () => (jedi ??= (say({ state: 'Loading suggestions' }), py.loadPackage('jedi', { messageCallback: () => {}, errorCallback: () => {} }).then(() => { py.runPython('import jedi; jedi.Interpreter("import sys; sys.", [{}]).complete(1, 16)'); return true }).catch(e => { console.warn('akademiq notebook', e); return false }).finally(() => say({ state: '' }))))
/** The newest question of each kind. Older ones are not worth an answer any more. */
const newest: Record<string, number> = {}

let line = Promise.resolve()
self.onmessage = ({ data: m }: MessageEvent<Ask>) => {
  if (m.do === 'help') newest[m.what] = m.ask
  line = line.then(async () => {
    if (m.do === 'start') { try { await start(m.folder) } catch (e) { say({ broken: (e as Error).message }) } return }
    if (!py) return
    if (m.do === 'help') {
      let answer = 'null'
      if (newest[m.what] === m.ask) try {
        if (m.what === 'mistake' || (await helper())) answer = kernelFn(m.what)(m.code, m.before, m.line, m.column)
      } catch (e) { console.debug('akademiq notebook', String(e)) }
      say({ help: m.ask, answer }); return
    }
    if (m.do === 'files') for (const f of m.files) { const path = '/course/' + f.path; py.FS.mkdirTree(path.slice(0, path.lastIndexOf('/'))); py.FS.writeFile(path, new Uint8Array(f.data)) }
    else if (m.do === 'call') { now = owner.get(m.key) ?? ''; try { kernelFn('call')(m.key, py.toPy(m.values)) } catch (e) { console.warn('akademiq notebook', e) } say({ called: m.key }) }
    else {
      now = m.id
      let ok = false
      try {
        try { await prepare(m.id, m.code); if (m.also) await prepare(m.id, m.also) } catch (e) { note(m.id, 'A package could not be loaded. Check your connection and try again.'); console.warn('akademiq notebook', e) }
        ok = await kernelFn('run')(m.code)
      } catch (e) { say({ id: m.id, out: JSON.stringify({ kind: 'error', data: { name: 'Python stopped', text: 'Press “Restart”, then run the cells again.', trace: String((e as Error).message).slice(-2000) } }) }) }
      say({ state: '' }); say({ id: m.id, done: ok })
    }
  })
}
