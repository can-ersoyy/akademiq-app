import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { CourseRec, LessonRec, Topic } from '../src/lib/types'
import { readNotebook } from '../src/lib/notebook'
import { importsOf, LIBRARIES, librariesPrompt, NOT_HERE, PLAIN, unsupported } from '../src/lib/libraries'
import { piecesOf, structured, WRITING, type Ask } from '../worker/prompts'
import { signInUrl } from '../src/lib/colab'
import { MODES } from '../worker/ai'
import { readLoose } from '../worker/json'
import { shapeOf } from '../worker/shapes'

;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const { ai, askLocal } = vi.hoisted(() => ({ ai: vi.fn(), askLocal: vi.fn() }))
vi.mock('../src/lib/backend', async o => ({ ...(await o<object>()), backend: { signedIn: () => false, ai } }))
vi.mock('../src/lib/local', () => ({ askLocal }))
const db = await import('../src/lib/db'), { makeNotebook, materialFor, partsOfTopic, readMade, shares } = await import('../src/lib/notebookai'), { isOwnNotebook, titleOf, topicsOf } = await import('../src/lib/notebooks')

const answer = (code = 'import numpy as np\nx = np.arange(3)\nprint(x)') => `Sure!\nTITLE: **Steps downhill**\n=== TEXT ===\n# Idea\nLoss $\\nu$.\n=== CODE ===\n${code}\n=== TEXT ===\nLook.\n=== CODE ===\nif x[0] == 0:\n    print("=== done ===")\n=== END ===`
const ask = (a: Partial<Ask> = {}): Ask => ({ mode: 'notebook', lang: 'de', title: 'T', labels: [], ...a }) as Ask

describe('the notebook of an AI is read', () => {
  test('texts and code in their order, with the spaces of the code', () => {
    expect(readMade(answer(), false)).toEqual({ title: 'Steps downhill', cut: false, cells: [{ code: false, text: '# Idea\nLoss $\\nu$.' }, { code: true, text: 'import numpy as np\nx = np.arange(3)\nprint(x)' }, { code: false, text: 'Look.' }, { code: true, text: 'if x[0] == 0:\n    print("=== done ===")' }] })
  })
  test('fences, installs and empty cells are left out', () => {
    const m = readMade('TITLE: A\n=== CODE ===\n```python\n!pip install numpy\n%matplotlib inline\nx = 1\n```\n=== TEXT ===\n\n=== CODE ===\n%%timeit\nx\n=== END ===', false)!
    expect(m.cells).toEqual([{ code: true, text: 'x = 1' }, { code: true, text: '%%timeit\nx' }])
  })
  test('a cell that broke off is dropped, but not if the end was reached', () => {
    expect(readMade(answer().replace('\n=== END ===', ''), true)).toMatchObject({ cut: true, cells: [{}, {}, { text: 'Look.' }] })
    expect(readMade(answer(), true)!.cells).toHaveLength(4)
  })
  test('an ordinary text with blocks of Python', () => {
    expect(readMade('TITLE: B\nFirst\n```python\nx = 1\n```\nThen\n```python\nprint(x)\n```', false)).toEqual({ title: 'B', cut: false, cells: [{ code: false, text: 'First' }, { code: true, text: 'x = 1' }, { code: false, text: 'Then' }, { code: true, text: 'print(x)' }] })
  })
  test('without code it is no notebook', () => { for (const t of ['', 'NONE', '=== TEXT ===\nhi\n=== END ===', '=== CODE ===\n# later\n=== END ===']) expect(readMade(t, false)).toBeNull() })
  test('the schema gives the same, and line breaks never become LaTeX', () => {
    const o = { title: 'S', cells: [{ kind: 'text', text: 'Rate $\\nu$', code: [] }, { kind: 'code', text: '', code: ['def f(u):', '    return u', '', 'nu = f(1)', 'print("a\\nu")'] }] }, shape = shapeOf(ask())!
    const read = (s: string) => { const got = readLoose(s)!; return readMade(shape.write(got.value as never, got.whole), !got.whole) }
    expect(read(JSON.stringify(o))).toEqual({ title: 'S', cut: false, cells: [{ code: false, text: 'Rate $\\nu$' }, { code: true, text: 'def f(u):\n    return u\n\nnu = f(1)\nprint("a\\nu")' }] })
    expect(read(JSON.stringify(o).slice(0, -12))!).toBeNull()
    expect(shape.write({ title: 'S', cells: [] }, true)).toBe('')
  })
})

describe('libraries', () => {
  const lock = JSON.parse(readFileSync('node_modules/pyodide/pyodide-lock.json', 'utf8')) as { info: { python: string }; packages: Record<string, { version: string; imports: string[] }> }
  const kernel = readFileSync('src/lib/kernel.py', 'utf8')
  test('every library that the AI may use can be loaded', () => {
    const there = new Set(Object.values(lock.packages).flatMap(p => p.imports))
    expect(Object.keys(LIBRARIES).filter(n => !there.has(n) && !PLAIN[n])).toEqual([])
  })
  test('the versions in the prompt are those of Pyodide', () => {
    const v = (n: string) => lock.packages[n].version.split('.'), p = librariesPrompt()
    for (const s of [`Python ${lock.info.python.split('.').slice(0, 2).join('.')} `, `NumPy ${v('numpy')[0]},`, `pandas ${v('pandas')[0]} `, `Matplotlib ${v('matplotlib').slice(0, 2).join('.')}.`]) expect(p).toContain(s)
  })
  test('what the kernel refuses is refused here', () => {
    const no = [.../^NO = \{(.*)\}$/m.exec(kernel)![1].matchAll(/'(\w+)':/g)].map(m => m[1])
    expect([...NOT_HERE].sort()).toEqual(no.sort()); expect(unsupported(no.map(n => `import ${n}`))).toEqual(no)
  })
  test('imports are found, but not in texts and comments', () => {
    expect(importsOf('import numpy as np, scipy.stats as st; import torch\nfrom sklearn.datasets import (\n  load_iris)\n# import jax\ns = """\nimport keras\n"""\ntry: import plotly\nexcept ImportError: pass\n  \nfrom .x import y\nimportant = 1')).toEqual(['numpy', 'scipy', 'torch', 'sklearn', 'plotly'])
    expect(unsupported(['import numpy as np\nfrom ipywidgets import interact\nfrom IPython.display import Math', 'import math, requests'])).toEqual(['requests'])
  })
})

describe('the task', () => {
  test('names the libraries in both forms, and what is not there', () => {
    expect(MODES).toContain('notebook'); expect(WRITING.has('notebook')).toBe(true)
    for (const p of [JSON.stringify(piecesOf(ask(), [])), structured(ask(), shapeOf(ask())!)]) {
      for (const n of Object.keys(LIBRARIES)) expect(p).toContain(`- ${n}: `)
      for (const n of NOT_HERE) expect(p).toContain(n)
      expect(p).toMatch(/Use only these/); expect(p).toMatch(/No internet/); expect(p).toMatch(/no pip/); expect(p).toContain('are in German')
    }
    expect(JSON.stringify(piecesOf(ask(), []))).toContain('=== CODE ===')
  })
})

const course = { id: 'c', title: 'C', lang: 'en', info: 'I like plots' } as CourseRec, topic: Topic = { id: 't', title: 'Descent', summary: 'Can minimise.', sources: [], problems: [] }
const lesson = { id: 'c/t', courseId: 'c', sections: [{ kind: 'idea', text: 'Go down.' }, { kind: 'explanation', text: 'Intro\n### Step size\nSmall.\n```plot\n{}\n```\n### Momentum\nHeavy.' }], cards: [], images: [], model: 'm', at: 1 } as LessonRec
test('Google is only asked for the files that akademiq makes itself', () => {
  const u = new URL(signInUrl('id.apps', 'https://akademiq.app', 's1')), q = Object.fromEntries(u.searchParams)
  expect(u.host).toBe('accounts.google.com'); expect(q).toEqual({ client_id: 'id.apps', redirect_uri: 'https://akademiq.app/colab', response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', state: 's1' })
})
describe('writing one', () => {
  beforeEach(() => { ai.mockReset(); askLocal.mockReset() })
  test('the material has the part, the wish and the chapter', () => {
    expect(partsOfTopic(lesson)).toEqual(['Step size', 'Momentum']); expect(partsOfTopic(undefined)).toEqual([])
    const m = materialFor(course, [{ topic, lesson }], [], { part: 1, wish: ' more plots ' })
    expect(m).toMatch(/PART OF THE TOPIC[^\n]*\n### Momentum\nHeavy\.\n\nWISH OF THE STUDENT:\nmore plots\n/); expect(m).toContain('Go down.'); expect(m).toContain('I like plots')
    expect(materialFor(course, [{ topic, lesson: undefined }], [], {})).not.toMatch(/PART OF|WISH|CHAPTER/)
  })
  test('is saved as a notebook of the person, with the topic', async () => {
    db.openAccount('ai-notebooks'); await db.put('lesson', lesson)
    ai.mockResolvedValue({ text: answer(), model: 'gem', cut: false })
    const a = await makeNotebook(course, [topic], {}, 'cloud'), b = await makeNotebook(course, [topic], {}, 'cloud')
    expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'notebook', lang: 'en', title: 'Descent', labels: [] }); expect(ai.mock.calls[1][0].context).toContain('NOTEBOOKS THAT ALREADY EXIST:\n- Steps downhill')
    expect([a, b].map(titleOf)).toEqual(['Steps downhill', 'Steps downhill 2']); expect(isOwnNotebook(a)).toBe(true); expect(a.topicId).toBe('t'); expect(a).not.toHaveProperty('topicIds'); expect(ai.mock.calls[0][0]).not.toHaveProperty('several'); expect(await db.get('notebook', a.id)).toMatchObject({ sha: a.sha, cells: {} })
    const raw = await (await db.getBlob(a.sha))!.text(), nb = readNotebook(raw)!
    expect(nb.model).toBe('gem'); expect(nb.python).toBe(true); expect(nb.cells.map(c => c.code)).toEqual([false, true, false, true]); expect(nb.cells[3].text).toBe('if x[0] == 0:\n    print("=== done ===")')
    const cells = JSON.parse(raw).cells; expect(new Set(cells.map((c: { id: string }) => c.id)).size).toBe(4); expect(cells[0].cell_type).toBe('markdown'); expect(cells[0]).not.toHaveProperty('outputs')
  })
  test('packages that do not run are named in a second try, and there is no third', async () => {
    db.openAccount('ai-notebooks-2')
    ai.mockResolvedValueOnce({ text: answer('import torch'), model: 'm', cut: false }).mockResolvedValueOnce({ text: answer(), model: 'm', cut: false })
    await makeNotebook(course, [topic], {}, 'cloud'); expect(ai.mock.calls[1][0].context).toMatch(/do not exist here: torch\./)
    ai.mockReset(); ai.mockResolvedValue({ text: answer('import torch'), model: 'm', cut: false })
    await expect(makeNotebook(course, [topic], {}, 'cloud')).rejects.toThrow('packages'); expect(ai).toHaveBeenCalledTimes(2); expect(await db.list('file', 'c')).toHaveLength(1)
  })
  test('for Colab it may use PyTorch and install packages, and says so in the file', async () => {
    db.openAccount('ai-notebooks-colab')
    ai.mockResolvedValue({ text: answer('%pip install -q cvxopt\nimport torch, cvxopt'), model: 'm', cut: false })
    const f = await makeNotebook(course, [topic], { colab: true }, 'cloud'), nb = readNotebook(await (await db.getBlob(f.sha))!.text())!
    expect(ai).toHaveBeenCalledTimes(1); expect(ai.mock.calls[0][0].colab).toBe(true); expect(nb.colab).toBe(true); expect(nb.cells[1].text).toBe('%pip install -q cvxopt\nimport torch, cvxopt')
    for (const p of [JSON.stringify(piecesOf(ask({ colab: true }), [])), structured(ask({ colab: true }), shapeOf(ask())!)]) { expect(p).toContain('PyTorch for neural networks'); expect(p).not.toContain('Never import torch') }
  })
  test('the AI on the device gets a short task, and nothing is saved without code', async () => {
    db.openAccount('ai-notebooks-3')
    askLocal.mockResolvedValueOnce({ text: answer(), model: 'device:x' }).mockResolvedValueOnce({ text: 'I cannot do this, sorry.', model: 'device:x' })
    expect((await makeNotebook(course, [topic], {}, 'device')).topicId).toBe('t'); expect(askLocal.mock.calls[0][0]).toContain('numpy, scipy, sympy, matplotlib, pandas, sklearn'); expect(ai).not.toHaveBeenCalled()
    await expect(makeNotebook(course, [topic], {}, 'device')).rejects.toThrow('no notebook'); expect(await db.list('file', 'c')).toHaveLength(1)
  })
  const other: Topic = { id: 'u', title: 'Convexity', summary: 'Can tell convex functions.', sources: [], problems: [] }, third: Topic = { id: 'v', title: 'Duality', summary: 'Can form the dual.', sources: [], problems: [] }
  test('short texts leave their room to long ones', () => {
    expect(shares([10, 1000, 1000], 210)).toEqual([10, 100, 100]); expect(shares([5, 0], 100)).toEqual([5, 0]); expect(shares([], 9)).toEqual([])
  })
  test('of several topics, all are named before their chapters, and none takes the room of the others', () => {
    const long = (t: string) => ({ ...lesson, sections: [{ kind: 'explanation', text: t.repeat(200_000) }] }) as LessonRec
    const m = materialFor(course, [{ topic, lesson: long('x') }, { topic: other, lesson: long('y') }, { topic: third, lesson: undefined }], [], { part: 1, wish: 'plots' })
    expect(m).toMatch(/^THE TOPICS OF THE NOTEBOOK[^\n]*\n1\. Descent: Can minimise\.\n2\. Convexity: Can tell convex functions\.\n3\. Duality: Can form the dual\.\n\nWISH/)
    expect(m).toContain('THE CHAPTER OF TOPIC 1, Descent:\nx'); expect(m).toContain('THE CHAPTER OF TOPIC 2, Convexity:\ny'); expect(m).not.toMatch(/PART OF THE TOPIC|CHAPTER OF TOPIC 3/)
    expect(m.length).toBeLessThan(91_000); expect(m.split('x').length).toBeGreaterThan(40_000); expect(m.split('y').length).toBeGreaterThan(40_000)
    const many = Array.from({ length: 60 }, (_, i) => ({ topic: { ...topic, id: `t${i}`, title: `Topic ${i}`, summary: 's'.repeat(400) }, lesson: long('x') })), small = materialFor(course, many, [], {}, 5000)
    expect(small).toContain('60. Topic 59'); expect(small.length).toBeLessThan(8000)
  })
  test('one notebook about several topics keeps all of them, and is known to each', async () => {
    db.openAccount('ai-notebooks-several'); await db.put('lesson', lesson)
    ai.mockResolvedValue({ text: answer(), model: 'm', cut: false })
    const f = await makeNotebook(course, [topic, other], {}, 'cloud')
    expect(ai).toHaveBeenCalledTimes(1); expect(ai.mock.calls[0][0]).toMatchObject({ title: 'Descent, Convexity', several: true }); expect(ai.mock.calls[0][0].context).toContain('Go down.')
    expect(await db.get('file', f.id)).toMatchObject({ topicId: 't', topicIds: ['t', 'u'] }); expect(topicsOf(f)).toEqual(['t', 'u'])
    await makeNotebook(course, [other], {}, 'cloud'); expect(ai.mock.calls[1][0].context).toContain('NOTEBOOKS THAT ALREADY EXIST:\n- Steps downhill')
    await makeNotebook(course, [third], {}, 'cloud'); expect(ai.mock.calls[2][0].context).not.toContain('ALREADY EXIST')
    await expect(makeNotebook(course, [], {}, 'cloud')).rejects.toThrow('no topics')
  })
  test('the whole course goes by its name, also on the device', async () => {
    db.openAccount('ai-notebooks-whole')
    ai.mockResolvedValue({ text: answer().replace(/TITLE.*\n/, ''), model: 'm', cut: false }); askLocal.mockResolvedValue({ text: answer(), model: 'device:x' })
    expect(titleOf(await makeNotebook(course, [topic, other, third], { whole: true }, 'cloud'))).toBe('C'); expect(ai.mock.calls[0][0].title).toBe('C')
    await makeNotebook(course, [topic, other, third], { whole: true }, 'device'); expect(askLocal.mock.calls[0][0]).toContain('several topics'); expect(askLocal.mock.calls[0][1]).toMatch(/^Course: C\nTHE TOPICS/)
  })
  test('the task asks for every topic only if there are several', () => {
    const p = (a: Partial<Ask>) => [JSON.stringify(piecesOf(ask(a), [])), structured(ask(a), shapeOf(ask(a))!)]
    for (const s of p({ several: true })) { expect(s).toContain('cover every topic of the list'); expect(s).not.toMatch(/one topic of a|PART OF THE TOPIC/) }
    for (const s of p({})) { expect(s).toContain('for one topic of a self-study course'); expect(s).not.toContain('cover every topic') }
  })
})
