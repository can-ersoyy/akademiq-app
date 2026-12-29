import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backend } from '../src/lib/backend'
import { boxed } from '../src/lib/boxes'
import { askHealed } from '../src/lib/heal'
import { forgetOwn, ownFor, PASTE, setOwn } from '../src/lib/own'
import { chatbotOn, forEyes, goOn, joinPasted, pasteJob, pastePrompt, pasteQueueCount, readPasted, setChatbot } from '../src/lib/paste'
import { BlobReader, BlobWriter, TextWriter, ZipReader } from '@zip.js/zip.js'
import { taskFiles, taskZip } from '../src/lib/pastezip'
import { picturesPdf, sizeOf } from '../src/lib/picpdf'
import { readQuiz } from '../src/lib/quiz'
import type { Ask } from '../worker/prompts'

const quiz = { mode: 'quiz', lang: 'en', title: 'Kernels', context: 'About kernels', labels: [] } as Ask
const q = (n: number) => ({ type: 'NUMBER', question: `What is $\\frac{${n}}{1}$?`, options: [], answer: [`${n}`], why: 'Divide.' })
const json = JSON.stringify({ questions: [q(1), q(2), q(3)] }), block = (s: string) => 'Sure!\n```json\n' + s + '\n```\nAnything else?'
const read = (s: string, a = quiz) => readPasted(a, 0, s)
const text = (r: ReturnType<typeof read>) => ('text' in r ? r.text : '')
afterEach(() => { while (pasteJob()) pasteJob()!.stop(); vi.restoreAllMocks() })

describe('the own chatbot', () => {
  it('gets the task, the material and the form of the answer in one text', () => {
    const p = pastePrompt(quiz, 0)
    expect(p).toContain('About kernels'); expect(p).toContain('"questions"'); expect(p).not.toContain('PDF'); expect(p.trim().endsWith('no placeholders.')).toBe(true)
    // A task whose answer is a plain text comes back in the same way.
    const hint = pastePrompt({ mode: 'hint', lang: 'en', title: 'P', labels: ['PROBLEM STATEMENT'] }, 1)
    expect(hint).toContain('"text"'); expect(hint).toContain('IMAGE 1: PROBLEM STATEMENT'); expect(hint).toContain('attached PDF')
  })
  it('without pictures, a chapter is not asked for figures', () => {
    const a = { mode: 'lesson', base: 'lecture', stage: 'part', depth: 'full', pages: 2, lang: 'en', title: 'T', context: 'x', labels: ['page #1'] } as Ask
    expect(pastePrompt(a, 1)).toContain('"figure"'); expect(pastePrompt(a, 0)).not.toContain('"figure"'); expect(pastePrompt(a, 0)).not.toContain('IMAGE 1')
  })
  it('writes a long topic with all its parts in one go', () => {
    const a = { mode: 'lesson', base: 'lecture', stage: 'whole', depth: 'deep', pages: 30, web: true, lang: 'en', title: 'T', context: 'x', labels: ['page 1'] } as Ask, p = pastePrompt(a, 1)
    expect(p).toContain('6 to 8 parts'); expect(p).toContain('900 to 1400 words'); expect(p).toContain('20 to 30 self-test questions'); expect(p).toContain('SOURCES marked S1'); expect(p).toContain('"sections"'); expect(p).toContain('"cards"'); expect(p).not.toContain('600 to 1200')
    const s = (section: string) => ({ section, content: [{ kind: 'text', text: section + '.' }] }), all = ['idea', 'explanation', 'formulas', 'example', 'mistakes'].map(s)
    expect(text(readPasted(a, 1, block(JSON.stringify({ sections: all, cards: [{ q: 'Q?', a: 'A.' }] }))))).toMatch(/=== EXPLANATION ===\nexplanation\.[\s\S]*=== CARDS ===[\s\S]*=== END ===$/)
  })
  it('shows proofs, tips and the others as boxes, however the chatbot wrote them', () => {
    const forms = ['```proof\nTITLE: Why\nBecause $x$.\n```', '```Proof: Why\nBecause $x$.\n```', '````proof\nTITLE: Why\nBecause $x$.\n````', '~~~proof\nTITLE: Why\nBecause $x$.\n~~~', ':::proof Why\nBecause $x$.\n:::'.replace('proof Why', 'proof: Why'), '#### Proof: Why\nBecause $x$.', '**Proof (Why).** Because $x$.']
    for (const s of forms) expect(boxed(`Before.\n\n${s}\n\n### After`)).toBe('Before.\n\n```proof\nTITLE: Why\nBecause $x$.\n```\n\n### After')
    for (const s of ['**Tip:** Check the sign.', '> [!TIP]\n> Check the sign.', '> **Tip:** Check the sign.', '```tip\nCheck the sign.\n```']) expect(boxed(s)).toBe('```tip\nCheck the sign.\n```')
    expect(boxed('**Proof.** First.\n\nThen. $\\blacksquare$\n\nAfter.')).toBe('```proof\nFirst.\n\nThen. $\\blacksquare$\n```\n\nAfter.')
    // What is no box stays exactly as it is.
    for (const s of ['**Idea:** this', '### Example\n\nText', 'A proof: short.', '```python\n# Proof: x\n**Tip:** y\n```', '> a quote', '**Example:** one\n\ntwo']) expect(boxed(s)).toBe(s)
    const a = { mode: 'lesson', stage: 'whole', depth: 'full', lang: 'en', title: 'T', labels: [] } as Ask
    const r = text(readPasted(a, 0, JSON.stringify({ sections: { Explanation: ['Plain.', { type: 'Proof', title: 'Why', content: 'Because.' }, { kind: 'definition', text: 'A thing.' }, { kind: 'text', text: '**Tip:** Look.' }] }, cards: [] })))
    expect(r).toContain('Plain.\n\n```proof\nTITLE: Why\nBecause.\n```\n\nA thing.\n\n```tip\nLook.\n```')
  })
  it('is read with text around it, without a code block, and with single backslashes', () => {
    for (const s of [json, block(json), `Here [1] it is: ${json}`, block(json.replace(/\\\\/g, '\\')), block(JSON.stringify(JSON.parse(json), null, 2))]) {
      const r = read(s); expect(r.is).toBe('whole'); const got = readQuiz(text(r), false); expect(got).toHaveLength(3); expect(got[0].q).toContain('\\frac{1}{1}')
    }
  })
  it('notices what is no answer, or the answer to another task', () => {
    expect(read('Sorry, I cannot do that.').is).toBe('none'); expect(read('{"problems": []}').is).toBe('other'); expect(read('{"questions": []}').is).toBe('other')
    expect(readPasted({ ...quiz, mode: 'hint' }, 0, '{"text": "Think of $x$."}')).toMatchObject({ is: 'whole', text: 'Think of $x$.' })
  })
  it('puts an answer together that came in two parts, wherever it stopped', () => {
    for (let at = 60; at < json.length - 3; at += 7) for (const rest of [json.slice(at), '```json\n' + json.slice(at) + '\n```', '```\n' + json.slice(Math.max(0, at - 20)) + '\n```', block(json)]) {
      const had = 'Sure!\n```json\n' + json.slice(0, at)
      expect(read(had).is).not.toBe('whole')
      expect(text(read(joinPasted(quiz, 0, had, rest)))).toBe(text(read(json)))
    }
    expect(goOn('```json\n' + json.slice(0, 90))).toContain(json.slice(60, 90))
  })
  it('is one more model: nothing goes to the server, and the answer looks like every other', async () => {
    const net = vi.spyOn(globalThis, 'fetch'), got = backend.ai({ ...quiz, model: 'paste' }, [])
    const job = pasteJob()!; expect(job.ask.mode).toBe('quiz'); expect('model' in job.ask).toBe(false)
    const r = read(json); if (!('text' in r)) throw new Error(); job.done(r)
    expect(await got).toMatchObject({ model: 'your own chatbot', cut: false }); expect(net).not.toHaveBeenCalled(); expect(pasteJob()).toBeUndefined()
  })
  it('can be the usual model for all tasks, but is never asked to repair formulas', async () => {
    const mem = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) })
    try {
      setOwn(o => ({ ...o, use: { writes: PASTE } })); expect(ownFor('quiz')).toBe(PASTE); expect(ownFor('hint')).toBeUndefined(); expect(ownFor('repair')).toBeUndefined(); expect(ownFor('quiz', 'gemini:x')).toBeUndefined()
      const net = vi.spyOn(globalThis, 'fetch'), got = askHealed(quiz, []), r = read(json.replace('Divide.', 'So $\\\\frac{1}{$.')); if (!('text' in r)) throw new Error()
      expect(pasteJob()).toBeDefined(); pasteJob()!.done(r)
      // The repair goes to the usual models. Nobody is signed in here, so the text stays as it is.
      expect((await got).text).toBe(r.text); expect(pasteJob()).toBeUndefined(); expect(net).not.toHaveBeenCalled()
    } finally { forgetOwn(); vi.unstubAllGlobals() }
  })
  it('several tasks wait for each other, and stopping one says so', async () => {
    const a = backend.ai({ ...quiz, title: 'A', model: 'paste' }, []), b = backend.ai({ ...quiz, title: 'B', model: 'paste' }, [])
    expect(pasteJob()!.ask.title).toBe('A'); pasteJob()!.stop(); await expect(a).rejects.toMatchObject({ message: 'pasteclosed' })
    expect(pasteJob()!.ask.title).toBe('B'); pasteJob()!.stop(); await expect(b).rejects.toThrow()
  })
  it('shows headings instead of marks', () => { expect(forEyes('=== QUESTION 1 ===\nHi ![a](fig:1:2,3,4,5)\n=== END ===')).toBe('### Question 1\nHi [picture: a]') })
  it('gives no answers away before a quiz or exercise is solved', () => {
    const s = forEyes(text(read(json)), 'quiz'); expect(s).toContain('Question 3'); expect(s).toContain('frac{3}{1}'); expect(s).not.toMatch(/ANSWER|WHY|Divide|NUMBER/)
    const p = forEyes('=== PROBLEM 1 ===\nTITLE: New\nPOINTS: 4\nCompute.\n=== SOLUTION 1 ===\nSecret\nline\n=== PROBLEM 2 ===\nMore\n=== SOLUTION 2 ===\nSecret\n=== END ===', 'practice'); expect(p).toContain('More'); expect(p).not.toContain('Secret')
  })
  it('fits into one ZIP, with an instruction that works without a message', async () => {
    const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 20, 1, 0, 3, 1, 17, 0, 0xff, 0xd9)), a = { mode: 'solve', lang: 'en', title: 'P', labels: ['PROBLEM STATEMENT', 'PROBLEM STATEMENT'] } as Ask
    const files = await new ZipReader(new BlobReader(await taskZip(a, [jpeg, jpeg]))).getEntries(); expect(files.map(f => f.filename)).toEqual(['START-HERE.txt', 'pages.pdf'])
    const s = await (files[0] as any).getData(new TextWriter()) as string; expect(s).toMatch(/^This text is my message to you/); expect(s).toContain('pages.pdf, which is in the same ZIP'); expect(s).not.toContain('attached PDF'); expect(s.trim().endsWith('no placeholders.')).toBe(true)
    expect(await (await (files[1] as any).getData(new BlobWriter())).text()).toContain('/Count 2')
    expect((await new ZipReader(new BlobReader(await taskZip(quiz, []))).getEntries()).map(f => f.filename)).toEqual(['START-HERE.txt'])
  })
  it('travels as a text file and a PDF, which every chatbot reads by itself', async () => {
    const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 20, 1, 0, 3, 1, 17, 0, 0xff, 0xd9)), a = { mode: 'solve', lang: 'en', title: 'P', labels: ['PROBLEM STATEMENT'] } as Ask, f = taskFiles(a, [jpeg], new Date(2026, 1, 1, 9, 5, 7))
    expect(f.map(x => [x.name, x.type])).toEqual([['START-HERE 090507.txt', 'text/plain'], ['pages 090507.pdf', 'application/pdf']])
    const f2 = taskFiles(a, [jpeg], new Date(2026, 1, 1, 9, 5, 42))
    expect(f2.map(x => x.name)).toEqual(['START-HERE 090542.txt', 'pages 090542.pdf'])
    const s = await f[0].text(); expect(s).toMatch(/^This text is my message to you/); expect(s).toContain('the PDF that I uploaded together with this file'); expect(s).not.toMatch(/ZIP/)
    expect(taskFiles(quiz, [])).toHaveLength(1)
  })
  it('puts pictures into one PDF', async () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 20, 1, 0, 3, 1, 17, 0, 0xff, 0xd9]); expect(sizeOf(jpeg)).toEqual({ width: 256, height: 20, gray: false })
    const s = await picturesPdf([btoa(String.fromCharCode(...jpeg)), btoa(String.fromCharCode(...jpeg))]).text(); expect(s).toContain('/Count 2'); expect(s).toContain('/Width 256 /Height 20')
  })
  it('accepts out-of-order partial JSON when another required field is present', () => {
    const lesson = { mode: 'lesson', stage: 'whole', depth: 'full', lang: 'en', title: 'T', labels: [] } as Ask
    const cut = '```json\n{"cards": [{"q": "Q?", "a": "A."}]'
    const r = readPasted(lesson, 0, cut)
    expect(r.is).toBe('cut')
  })
  it('strips long commentary after a closing fence when stitching continuations', () => {
    const at = 90
    const had = '```json\n' + json.slice(0, at) + '\n```\n' + 'This answer was cut short. '.repeat(20)
    const rest = '```json\n' + json.slice(at) + '\n```'
    expect(text(read(joinPasted(quiz, 0, had, rest)))).toBe(text(read(json)))
  })
  it('reports queue count as tasks are added and removed', async () => {
    expect(pasteQueueCount()).toBe(0)
    const a = backend.ai({ ...quiz, title: 'A', model: 'paste' }, [])
    const b = backend.ai({ ...quiz, title: 'B', model: 'paste' }, [])
    expect(pasteQueueCount()).toBe(2)
    pasteJob()!.stop(); await expect(a).rejects.toThrow()
    expect(pasteQueueCount()).toBe(1)
    pasteJob()!.stop(); await expect(b).rejects.toThrow()
    expect(pasteQueueCount()).toBe(0)
  })
  it('scopes chatbotOn and setChatbot per user', () => {
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) })
    try {
      mem.set('akademiq-user', JSON.stringify({ id: 'u1' }))
      expect(chatbotOn()).toBe(false)
      setChatbot(true)
      expect(chatbotOn()).toBe(true)
      mem.set('akademiq-user', JSON.stringify({ id: 'u2' }))
      expect(chatbotOn()).toBe(false)
      mem.set('akademiq-user', JSON.stringify({ id: 'u1' }))
      expect(chatbotOn()).toBe(true)
      setChatbot(false)
      expect(chatbotOn()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
