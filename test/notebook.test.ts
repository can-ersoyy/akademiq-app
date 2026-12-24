import 'fake-indexeddb/auto'
import { describe, expect, test, vi } from 'vitest'
import { addBlock, blocksOf, cellsFor, colours, inCode, joinCells, moveBlock, removeBlock, restoreBlock, simple, fileAt, filesFor, markdown, readNotebook, withBlocks, withTexts, writeBlock, type Cells } from '../src/lib/notebook'
import { merge } from '../src/lib/merge'
import type { FileRec } from '../src/lib/types'

;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const db = await import('../src/lib/db'), { deleteNotebook, isOwnNotebook, newNotebook, notebooksOf, renameNotebook, titleOf } = await import('../src/lib/notebooks')

const f = (path: string) => ({ id: path, path, name: path.split('/').at(-1) }) as FileRec
const files = ['w6/lecture/eqtl/genotype.txt', 'w3/extdata/eqtl/genotype.txt', 'w3/extdata/flights/flightsLAX.csv', 'names/1880.boy.csv', 'names/1881.boy.csv', 'ex7/nb/nn_utils.py', 'ex7/sol/nn_utils.py', 'ex7/nb/net/__init__.py', 'ex8/hw/img/a b.png', 'ex8/in/img/a b.png'].map(f)
const paths = (code: string, from = 'w7/live.ipynb') => filesFor(code, from, files).map(x => x.path)

describe('files of a notebook', () => {
  test('a folder and a name put together, though the folder is elsewhere', () => {
    expect(paths(`d = pd.read_csv("../x/extdata/eqtl/" + "genotype.txt")`)).toEqual(['w3/extdata/eqtl/genotype.txt'])
    expect(paths(`pd.read_csv(datadir + 'flightsLAX.csv')`)).toEqual(['w3/extdata/flights/flightsLAX.csv'])
  })
  test('many files at once', () => expect(paths(`glob.glob("names/*.boy.csv")`)).toEqual(['names/1880.boy.csv', 'names/1881.boy.csv']))
  test('helpers next to the notebook, not those of the solution', () => {
    expect(paths('import numpy as np, nn_utils  # help', 'ex7/nb/a.ipynb')).toEqual(['ex7/nb/nn_utils.py'])
    expect(paths('from net.layers import X', 'ex7/nb/a.ipynb')).toEqual(['ex7/nb/net/__init__.py'])
  })
  test('nothing else is loaded', () => expect(paths('x = "https://a.b/genotype.txt"\nprint("done.")')).toEqual([]))
  test('pictures of the same folder come first', () => expect(fileAt('img/a b.png', 'ex8/in/n.ipynb', files)?.path).toBe('ex8/in/img/a b.png'))
})

const raw = JSON.stringify({ nbformat: 4, metadata: { kernelspec: { language: 'python' } }, cells: [
  { cell_type: 'markdown', source: ['# A\n', '![x](attachment:p.png) and <img src="img/a%20b.png" width=3>'], attachments: { 'p.png': { 'image/png': 'QUJD' } } },
  { cell_type: 'code', source: 'x = 1\n', outputs: [{ output_type: 'stream', name: 'stdout', text: ['a', 'b'] }, { output_type: 'error', ename: 'E', evalue: 'v', traceback: ['\u001b[31mred\u001b[0m'] }, { output_type: 'display_data', data: { 'application/vnd.jupyter.widget-view+json': {}, 'text/plain': 'interactive(...)' } }] }] })
test('a notebook is read with pictures and results', () => {
  const nb = readNotebook(raw)!
  expect(nb.python).toBe(true); expect(nb.cells[0].pictures['p.png']).toBe('data:image/png;base64,QUJD')
  expect(markdown(nb.cells[0].text)).toEqual([{ text: '# A\n' }, { alt: 'x', src: 'attachment:p.png' }, { text: ' and ' }, { alt: '', src: 'img/a b.png' }])
  expect(nb.cells[1].outputs).toEqual([{ kind: 'stream', name: 'stdout', text: 'ab' }, { kind: 'error', name: 'E', text: 'v', trace: 'red' }])
  expect(readNotebook('{')).toBeNull()
})
test('the saved file has the own code', () => { const c = JSON.parse(withTexts(raw, new Map([[1, 'y = 2\nz']]))).cells[1]; expect(c.source).toEqual(['y = 2\n', 'z']); expect(c.outputs).toEqual([]) })
test('colours never change the code', () => { const code = 'def f(x):  # no "text"\n    return f"{x}\'s" + \'\'\'a\nb\'\'\' + 1.5e3 @ y'; expect(colours(code).map(p => p.text).join('')).toBe(code); expect(colours(code).map(p => p.kind).filter(Boolean)).toEqual(['word', 'name', 'note', 'word', 'str', 'str', 'num']) })
test('two devices keep the latest text of each cell', () => {
  const rec = (cells: object, at: number, sha = 's') => ({ id: 'f', courseId: 'c', sha, cells, at })
  expect(merge('notebook', rec({ 1: { text: 'a', at: 5 }, 2: { text: 'm', at: 1 } }, 5), rec({ 2: { text: 't', at: 3 } }, 3)).data.cells).toEqual({ 1: { text: 'a', at: 5 }, 2: { text: 't', at: 3 } })
  expect(merge('notebook', rec({}, 1, 'old'), rec({}, 2)).data.sha).toBe('s')
})
describe('suggestions without Python', () => {
  const at = (code: string, all = [code]) => simple(code, code.length, all)?.items.map(i => i.text)
  test('names of the notebook and words of Python', () => {
    expect(at('wei', ['weights = 1', 'wei'])).toEqual(['weights'])
    expect(at('ret')).toEqual(['return'])
    expect(at('unknown_name')).toBeUndefined(); expect(at('np.wei', ['weights', 'np.wei'])).toBeUndefined()
  })
  test('none in texts and comments', () => {
    const c = (s: string) => inCode(s, s.length)
    expect([c('x = 1'), c('# wei'), c('"wei'), c("f'''a\nb"), c('"done"'), c('x["a"].co'), c('""')]).toEqual([true, false, false, false, true, true, true])
  })
})

describe('cells that the person adds, moves and deletes', () => {
  const nb = readNotebook(raw)!, list = (c: Cells) => blocksOf(nb, c), keys = (c: Cells) => list(c).map(b => b.key), step = (c: Cells, now: Cells) => joinCells(c, now)
  const added = (c: Cells, i: number, kind: 'code' | 'text', key: string, at = 10) => step(c, addBlock(list(c), c, i, kind, key, at))
  const texts = (json: string) => JSON.parse(json).cells.map((c: any) => [c.cell_type, [c.source].flat().join('')])

  test('a record from before still means the same', () => {
    const old: Cells = { 1: { text: 'x = 2', at: 5 }, 0: { text: null, at: 6 } }
    expect(list(old).map(b => [b.key, b.code, b.changed, b.text])).toEqual([['0', false, false, nb.cells[0].text], ['1', true, true, 'x = 2']])
    expect(JSON.parse(withBlocks(raw, list({})))).toEqual(JSON.parse(raw))
  })
  test('new cells at the start, between and at the end', () => {
    let c = added({}, 0, 'text', 'na'); c = added(c, 2, 'code', 'nb'); c = added(c, 4, 'text', 'nc')
    expect(keys(c)).toEqual(['na', '0', 'nb', '1', 'nc'])
    c = step(c, writeBlock(c, list(c)[0], '# $x^2$', 20)); c = step(c, writeBlock(c, list(c)[2], 'y = 1\nz', 20))
    expect(texts(withBlocks(raw, list(c)))).toEqual([['markdown', '# $x^2$'], ['markdown', nb.cells[0].text], ['code', 'y = 1\nz'], ['code', 'x = 1\n'], ['markdown', '']])
    // What was saved reads the same when it is opened again.
    expect(readNotebook(withBlocks(raw, list(c)))!.cells.map(x => x.text)).toEqual(list(c).map(b => b.text))
  })
  test('a text of the course can be changed and set back', () => {
    let c = step({}, writeBlock({}, list({})[0], 'mine', 5)); expect(list(c)[0]).toMatchObject({ text: 'mine', changed: true })
    c = step(c, writeBlock(c, list(c)[0], nb.cells[0].text, 6)); expect(list(c)[0].changed).toBe(false)
  })
  test('moving stops at both ends, and deleting can be undone', () => {
    let c = added({}, 2, 'code', 'na')
    expect(moveBlock(list(c), c, '0', -1)).toEqual({}); expect(moveBlock(list(c), c, 'na', 1)).toEqual({})
    c = step(c, moveBlock(list(c), c, 'na', -1, 20)); expect(keys(c)).toEqual(['0', 'na', '1'])
    c = step(c, moveBlock(list(c), c, '0', 1, 21)); expect(keys(c)).toEqual(['na', '0', '1'])
    const b = list(c)[1]; c = step(c, removeBlock(c, b, 22)); expect(keys(c)).toEqual(['na', '1'])
    c = step(c, restoreBlock(c, b, 23)); expect(keys(c)).toEqual(['na', '0', '1'])
  })
  test('there is always room between two cells', () => {
    let c: Cells = {}; const want = ['0']
    for (let i = 0; i < 200; i++) { c = added(c, i + 1, 'code', 'n' + i, i); want.push('n' + i) }
    expect(keys(c)).toEqual([...want, '1'])
  })
  test('a clock that is behind does not lose changes', () => {
    let c = added({}, 2, 'code', 'na', 1000)
    c = step(c, writeBlock(c, list(c)[2], 'late', 1)); c = step(c, moveBlock(list(c), c, 'na', -1, 1))
    expect(list(c)[1]).toMatchObject({ key: 'na', text: 'late' })
  })
  test('one device writes in a cell, another one moves it or adds its own', () => {
    const rec = (cells: Cells, at: number, sha = 's') => ({ id: 'f', courseId: 'c', sha, cells, at }), base = added({}, 2, 'code', 'na')
    const a = step(base, writeBlock(base, list(base)[2], 'x', 20)), b = added(step(base, moveBlock(list(base), base, 'na', -1, 30)), 3, 'text', 'nb', 31)
    for (const [x, y] of [[a, b], [b, a]]) { const c = merge('notebook', rec(x, 1), rec(y, 2)).data.cells; expect(keys(c)).toEqual(['0', 'na', '1', 'nb']); expect(list(c)[1]).toMatchObject({ text: 'x', code: true }) }
  })
  test('a new version of the file keeps what the person added', () => {
    const cells = { ...added({}, 2, 'code', 'na'), 1: { text: 'old', at: 5 } }, rec = { id: 'f', courseId: 'c', sha: 'old', cells, at: 5 }
    expect(Object.keys(cellsFor(rec, 'old'))).toHaveLength(2); expect(Object.keys(cellsFor(rec, 'new'))).toEqual(['na'])
    const m = merge('notebook', rec, { ...rec, sha: 'new', cells: {}, at: 9 }); expect(m.data.sha).toBe('new'); expect(Object.keys(m.data.cells)).toEqual(['na']); expect(m.dirty).toBe(true)
  })
})

describe('notebooks that a person makes', () => {
  test('made, named, listed and deleted', async () => {
    db.openAccount('own-notebooks')
    const a = await newNotebook('c'), b = await newNotebook('c'), c = await newNotebook('c', ' My / sheet ')
    expect([a, b, c].map(titleOf)).toEqual(['New notebook', 'New notebook 2', 'My - sheet'])
    expect(isOwnNotebook(a)).toBe(true); expect(a.sha).not.toBe(b.sha)
    const nb = readNotebook(await (await db.getBlob(a.sha))!.text())!
    expect(nb.python).toBe(true); expect(nb.cells).toMatchObject([{ code: true, text: '' }])
    await renameNotebook(a, 'Week 1'); await renameNotebook(b, '  ')
    await deleteNotebook(c)
    expect(notebooksOf(await db.list('file', 'c')).map(titleOf).sort()).toEqual(['New notebook 2', 'Week 1'])
    expect(await db.getBlob(c.sha)).toBeUndefined(); expect(await db.getBlob(b.sha)).toBeTruthy()
  })
  test('notebooks of the course are listed, but neither renamed nor deleted', async () => {
    db.openAccount('course-notebooks')
    const f: FileRec = { id: 'x', courseId: 'c', path: 'w/a.ipynb', name: 'a.ipynb', folder: 'w', order: 1, sha: 's', size: 1, mime: 'application/x-ipynb+json', category: 'exercise', forId: null, markers: [], bands: [] }
    await db.put('file', f, { ...f, id: 'y', mime: 'application/pdf' }, { ...f, id: 'z', replacedBy: 'x' })
    await renameNotebook(f, 'b'); await deleteNotebook(f)
    expect(notebooksOf(await db.list('file', 'c'))).toEqual([f])
  })
})
