import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aroundPassage, brokenMaths, findPassage, replacePassage, seen, tidyPassage } from '../src/lib/passage'
import { piecesOf, prompt, WRITING, type Ask } from '../worker/prompts'
import { fit } from '../src/lib/ollama'

const asked: any[] = [], answers: (string | object)[] = []
vi.mock('../src/lib/sync', () => ({ syncSoon() {} }))
vi.mock('../src/lib/backend', async () => { const { ApiError } = await import('../src/lib/apierror'); return { ApiError, backend: { signedIn: () => true, ai: async (a: object) => { asked.push(a); const x = answers.shift() ?? 'new'; return typeof x === 'string' ? { text: x, model: 'm' } : x } } } })
vi.mock('../src/lib/local', () => ({ askLocal: async (system: string, user: string) => { asked.push({ system, user }); return { text: String(answers.shift()), model: 'device:x' } } }))

const get = (s: string, sel: string, before = 0) => findPassage(s, sel, before)?.text
describe('finding a selection in the source', () => {
  it('finds plain words, and nothing that is not there', () => {
    expect(get('One two three.', 'two')).toBe('two'); expect(get('One two.', 'four')).toBeUndefined(); expect(get('One two.', '...')).toBeUndefined()
  })
  it('takes whole formulas, inline and displayed', () => {
    expect(get('So $a^2$ is $\\frac{a}{b}$ here.', 'is $\\frac{a}{b}$')).toBe('is $\\frac{a}{b}$')
    expect(get('Text\n\n$$\n\\int_0^1 x\\,dx\n$$\n\nend', '$\\int_0^1 x\\,dx$')).toBe('$$\n\\int_0^1 x\\,dx\n$$')
    const env = '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}'
    expect(get(`x\n\n${env}\n\ny`, `$${env}$`)).toBe(env)
  })
  it('takes broken LaTeX with its signs', () => {
    expect(get('The value \\frac{a}{b} is', 'frac{a}{b}')).toBe('\\frac{a}{b}')
    expect(get('We get $\\frac{a}{b = 1$ now', '$\\frac{a}{b = 1$')).toBe('$\\frac{a}{b = 1$')
    expect(get('We get $x^2 + y and', 'x^2 + y')).toBe('$x^2 + y')
  })
  it('sees through Markdown, and never cuts marks in half', () => {
    expect(get('A **bold word** here', 'bold')).toBe('bold')
    expect(get('A **bold word** here', 'word here')).toBe('**bold word** here')
    expect(get('1. first\n2. second\n3. third', 'first second')).toBe('first\n2. second')
    expect(get('| a | b |\n|---|---|\n| one | two |', 'one two')).toBe('one | two')
    expect(get('See [the page](https://x.org/abc) now', 'the page now')).toBe('[the page](https://x.org/abc) now')
  })
  it('chooses the right one of several, also behind a plot and in a box', () => {
    const s = 'the slope\n\n```plot\n{"title":"the slope"}\n```\n\nthe slope\n\n```proof\nTITLE: Why\nthe slope\n```'
    expect(findPassage(s, 'the slope', 0)!.start).toBe(0)
    expect(findPassage(s, 'the slope', 8)!.start).toBe(s.indexOf('the slope', 40))
    expect(findPassage(s, 'the slope', seen('the slope the slope Why').length)!.start).toBe(s.lastIndexOf('the slope'))
  })
  it('does not reach across the border of a box', () => { expect(get('one\n\n```tip\ntwo\n```', 'one two')).toBeUndefined() })
  it('still finds regular text when an unclosed formula sits before or after a box', () => {
    const s = 'Broken $$ x + 1\n\n```example\nTITLE: Demo\nRegular text inside.\n```\n\nMore $$ y = 2'
    expect(get(s, 'Regular text inside.')).toBe('Regular text inside.')
    expect(get(s, 'Broken')).toBe('Broken')
    expect(get(s, 'More')).toBe('More')
  })
  it('finds regular text between two boxes', () => {
    const s = '```tip\nA helpful tip.\n```\n\nRegular prose between boxes.\n\n```example\nTITLE: Demo\nInside the second box.\n```'
    expect(get(s, 'Regular prose between boxes.')).toBe('Regular prose between boxes.')
    expect(get(s, 'Inside the second box.')).toBe('Inside the second box.')
  })
  it('keeps signs that were selected, and only those', () => { expect(get('Say (this). Then', '(this).')).toBe('(this).'); expect(get('Say (this). Then', 'this')).toBe('this') })
})

describe('putting the new version in its place', () => {
  it('changes nothing else', () => {
    const s = 'a $x$ b $x$ c', p = findPassage(s, '$x$', 3)!
    expect(replacePassage(s, p, '$&$1')).toBe('a $x$ b $&$1 c')
  })
  it('finds a passage that moved, but never guesses', () => {
    const p = findPassage('one two', 'two')!
    expect(replacePassage('zero one two', p, 'X')).toBe('zero one X'); expect(replacePassage('two, zero one two', p, 'X')).toBeNull(); expect(replacePassage('one', p, 'X')).toBeNull()
  })
  it('takes wrapping and signs away that are there already', () => {
    const tidy = (a: string, s: string, sel: string) => tidyPassage(a, s, findPassage(s, sel)!)
    expect(tidy('```latex\n$x$\n```', 'a word', 'word')).toBe('$x$')
    expect(tidy('PASSAGE:\nnew', 'a word', 'word')).toBe('new')
    expect(tidy('### New title', '### Old title\n\nText', 'Old title')).toBe('New title')
    expect(tidy('- new', '- old', 'old')).toBe('new')
    expect(tidy('one\ntwo', '| a | b |', 'b')).toBe('one two')
    expect(tidy('```tip\nx\n```', 'a word', 'word')).toBeNull(); expect(tidy('  ', 'a word', 'word')).toBeNull(); expect(tidy('x'.repeat(5000), 'a word', 'word')).toBeNull()
    expect(tidy('```py\nx\n```\nand', '```proof\nold\n```', 'old')).toBe('~~~py\nx\n~~~\nand')
  })
  it('knows which formulas are broken', () => {
    expect(brokenMaths('Fine $\\frac{a}{b}$ and\n\n$$x^2$$')).toEqual([])
    expect(brokenMaths('$\\frac{a}{b$')).toHaveLength(1)
    expect(brokenMaths('so \\frac{a}{b}')[0]).toContain('outside'); expect(brokenMaths('so $x')[0]).toContain('partner')
  })
  it('sends the passage apart from the text around it', () => {
    const s = 'Before. word After.', t = aroundPassage(s, findPassage(s, 'word')!)
    expect(t).toMatch(/BEFORE[^\n]*\nBefore\.[\s\S]*PASSAGE:\nword\n[\s\S]*AFTER[^\n]*\nAfter\./)
  })
})

describe('the task for the AI', () => {
  const ask = (o: Partial<Ask>): Ask => ({ mode: 'rework', lang: 'en', title: 't', labels: [], context: 'PASSAGE:\nx', ...o })
  it('says what to do, and keeps official texts as they are', () => {
    expect(prompt(ask({ fix: 'latex' }))).toContain('Change no words'); expect(prompt(ask({ fix: 'clarify' }))).toContain('clearer')
    expect(prompt(ask({ fix: 'again', exact: true }))).toContain('Never change the task'); expect(prompt(ask({ fix: 'again' }))).not.toContain('Never change the task')
    expect(prompt(ask({ fix: 'nonsense' as never }))).not.toContain('undefined'); expect(WRITING.has('rework')).toBe(false)
  })
  it('the wish goes along, to the cloud and to Ollama', () => {
    const a = ask({ fix: 'own', question: 'Add a step' })
    expect(JSON.stringify(piecesOf(a, []))).toContain('Add a step'); expect(fit(a, [], false, 8192).text).toContain('Add a step')
  })
})

describe('a passage of a saved text', async () => {
  const db = await import('../src/lib/db'), { applyDraft, locatePassage, reworkPassage, sourceOf } = await import('../src/lib/rework'), { textsOf, view } = await import('../src/lib/translate')
  const T = { kind: 'lesson', part: 'explanation', id: 'c/t1', courseId: 'c', title: 'Topic' } as const
  const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'idea' as const, text: 'The idea.' }, { kind: 'explanation' as const, text: 'First words here.\n\nBroken $\\frac{a}{b$ formula.\n\nLast words here.' }], cards: [], images: [], model: 'm', at: 7 }
  const save = async (lang: string, texts: string[]) => db.put('translation', { id: `c/${lang}/lesson/c/t1`, courseId: 'c', lang, what: 'lesson/c/t1', sig: textsOf(lesson).sig, texts, model: 'm', at: 1 })
  const DE = ['Die Idee.', 'Erste Worte hier.', 'Kaputte $\\frac{a}{b$ Formel.', 'Letzte Worte hier.']
  const german = async () => view('de', new Map((await db.list('translation', 'c')).map(t => [t.what, t]))).lesson((await db.get('lesson', 'c/t1'))!).sections[1].text
  beforeEach(async () => { asked.length = answers.length = 0; db.openAccount('p' + Math.random()); await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 }); await db.put('lesson', lesson) })

  it('is asked for alone, shown first, then replaced, and can be undone', async () => {
    const p = await locatePassage(T, 'Broken $\\frac{a}{b$', 14); answers.push('Fixed $\\frac{a}{b}$')
    const d = await reworkPassage(T, p, 'latex', '', 'cloud')
    expect(asked[0]).toMatchObject({ mode: 'rework', fix: 'latex', lang: 'en', title: 'Topic', labels: [] }); expect(asked[0].context).toContain('PASSAGE:\nBroken $\\frac{a}{b$'); expect(asked[0].context).toContain('FORMULA PROGRAM')
    expect(d.broken).toEqual([]); expect(await db.get('lesson', 'c/t1')).toEqual(lesson)
    const undo = await applyDraft(T, d)
    expect(await db.get('lesson', 'c/t1')).toEqual({ ...lesson, sections: [lesson.sections[0], { kind: 'explanation', text: 'First words here.\n\nFixed $\\frac{a}{b}$ formula.\n\nLast words here.' }] })
    await undo(); expect(await db.get('lesson', 'c/t1')).toEqual(lesson)
  })
  it('stays as it is if the answer broke off, is empty, or the text changed meanwhile', async () => {
    const p = await locatePassage(T, 'Last words', 40)
    answers.push({ text: 'half', model: 'm', cut: true }, ' ')
    await expect(reworkPassage(T, p, 'again', '', 'cloud')).rejects.toThrow('unusable'); await expect(reworkPassage(T, p, 'again', '', 'cloud')).rejects.toThrow('unusable')
    await db.put('lesson', { ...lesson, sections: [{ kind: 'explanation', text: 'Something else.' }] })
    await expect(applyDraft(T, { passage: p, text: 'x' })).rejects.toThrow('moved'); expect(await sourceOf(T)).toBe('Something else.')
    await expect(locatePassage(T, 'Last words', 0)).rejects.toThrow('moved')
  })
  it('works with the AI on the device', async () => {
    answers.push('Final words'); const d = await reworkPassage(T, await locatePassage(T, 'Last words', 40), 'own', 'Other word', 'device')
    expect(asked[0].system).toContain('Other word'); expect(d).toMatchObject({ text: 'Final words', model: 'device:x' })
  })
  it('translations keep everything else, and get a repaired formula too', async () => {
    await save('de', DE)
    const undo = await applyDraft(T, { passage: await locatePassage(T, '$\\frac{a}{b$', 20), text: '$\\frac{a}{b}$' })
    expect(await german()).toBe('Erste Worte hier.\n\nKaputte $\\frac{a}{b}$ Formel.\n\nLetzte Worte hier.')
    await undo(); expect((await db.list('translation', 'c'))[0].texts).toEqual(DE)
    await applyDraft(T, { passage: await locatePassage(T, 'First words here.', 0), text: 'New one.\n\nNew two.' })
    expect(await german()).toBe('New one.\n\nNew two.\n\nKaputte $\\frac{a}{b$ Formel.\n\nLetzte Worte hier.')
  })
  it('a translation can be changed itself, one paragraph at a time', async () => {
    await save('de', DE); const G = { ...T, lang: 'de' }
    const undo = await applyDraft(G, { passage: await locatePassage(G, 'Letzte Worte', 40), text: 'Neue Worte' })
    expect(await german()).toContain('Neue Worte hier.'); expect(await db.get('lesson', 'c/t1')).toEqual(lesson)
    await undo(); expect((await db.list('translation', 'c'))[0].texts).toEqual(DE)
    await expect(applyDraft(G, { passage: await locatePassage(G, 'Formel. Letzte', 25), text: 'x' })).rejects.toThrow('oneparagraph')
  })
  it('changes problems, solutions and AI solutions as well', async () => {
    await db.put('typeset', { id: 'f/1', courseId: 'c', sha: 's', solutionSha: 's', text: 'Same task.', solution: 'Same way.', images: [], doubt: false, model: 'm', at: 1 }); await db.put('aisolution', { id: 'f/1', courseId: 'c', text: 'My way.', model: 'm', at: 1 })
    const S = { kind: 'typeset', part: 'solution', id: 'f/1', courseId: 'c', title: 'x' } as const, A = { kind: 'aisolution', id: 'f/1', courseId: 'c', title: 'x' } as const
    await applyDraft(S, { passage: await locatePassage(S, 'Same', 0), text: 'Better' }); await applyDraft(A, { passage: await locatePassage(A, 'My', 0), text: 'Our' })
    expect(await db.get('typeset', 'f/1')).toMatchObject({ text: 'Same task.', solution: 'Better way.' }); expect((await db.get('aisolution', 'f/1'))?.text).toBe('Our way.')
  })
  it('changes quizzes, flashcards, chat messages and explained terms and saves them', async () => {
    await db.put('lesson', { ...lesson, cards: [{ q: 'Old Q', a: 'Old A' }] })
    await db.put('quiz', { id: 'q1', courseId: 'c', topicId: 't1', title: 'Quiz 1', questions: [{ type: 'one', q: 'Broken Q', options: ['Opt A', 'Opt B'], right: [0], why: 'Broken $\\frac{1}{2$ why.' }], tries: [], model: 'm', at: 1 })
    await db.put('chat', { id: 'ch1', courseId: 'c', at: 1, messages: [{ id: 'm1', role: 'user', text: 'hi', at: 1 }, { id: 'm2', role: 'assistant', text: 'Broken answer.', at: 2 }] })
    await db.put('term', { id: 'tm1', courseId: 'c', place: 'p', start: 0, quote: 'q', term: 't', around: 'a', text: 'Old explanation.', model: 'm', at: 1 })
    const Qwhy = { kind: 'quiz', id: 'q1', q: 0, field: 'why', courseId: 'c', title: 'Quiz 1' } as const
    const Qopt = { kind: 'quiz', id: 'q1', q: 0, field: 'option', opt: 1, courseId: 'c', title: 'Quiz 1' } as const
    const Card = { kind: 'card', id: 'c/t1', card: 0, side: 'a', courseId: 'c', title: 'Topic' } as const
    const Chat = { kind: 'chat', id: 'ch1', msg: 1, courseId: 'c', title: 'Chat' } as const
    const Term = { kind: 'term', id: 'tm1', courseId: 'c', title: 'Review' } as const
    const undo = await applyDraft(Qwhy, { passage: await locatePassage(Qwhy, '$\\frac{1}{2$', 7), text: '$\\frac{1}{2}$' })
    expect((await db.get('quiz', 'q1'))?.questions[0].why).toBe('Broken $\\frac{1}{2}$ why.')
    await undo(); expect((await db.get('quiz', 'q1'))?.questions[0].why).toBe('Broken $\\frac{1}{2$ why.')
    await applyDraft(Qopt, { passage: await locatePassage(Qopt, 'Opt B', 0), text: 'Option B' })
    await applyDraft(Card, { passage: await locatePassage(Card, 'Old A', 0), text: 'Fixed A' })
    await applyDraft(Chat, { passage: await locatePassage(Chat, 'Broken', 0), text: 'Fixed' })
    await applyDraft(Term, { passage: await locatePassage(Term, 'Old', 0), text: 'New' })
    expect((await db.get('quiz', 'q1'))?.questions[0].options).toEqual(['Opt A', 'Option B'])
    expect((await db.get('lesson', 'c/t1'))?.cards[0].a).toBe('Fixed A')
    expect((await db.get('chat', 'ch1'))?.messages[1].text).toBe('Fixed answer.')
    expect((await db.get('term', 'tm1'))?.text).toBe('New explanation.')
  })
})
