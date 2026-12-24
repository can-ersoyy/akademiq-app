import { describe, expect, test } from 'vitest'
import { colours, inCode, simple, fileAt, filesFor, markdown, readNotebook, withTexts } from '../src/lib/notebook'
import { merge } from '../src/lib/merge'
import type { FileRec } from '../src/lib/types'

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
