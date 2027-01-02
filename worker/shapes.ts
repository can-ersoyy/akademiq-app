import { DEPTHS } from '../src/lib/depth'
import { languageName } from '../src/lib/languages'
import type { Ask } from './prompts'

/*
 * What the AI has to answer, as a schema for each task. It gives content only: which question, which options, which
 * numbers a plot has. How that looks is decided by the app. `write` turns the checked content into the form in which
 * courses are stored, so texts from before and those of the AI on a device are read by the same code.
 */
type Schema = { type: string; description?: string; properties?: Record<string, Schema | Any>; required?: string[]; additionalProperties?: boolean; items?: Schema | Any; enum?: string[] }
type Any = { anyOf: Schema[] }
const str = (description = ''): Schema => ({ type: 'string', ...(description ? { description } : {}) })
const num = (description = ''): Schema => ({ type: 'number', ...(description ? { description } : {}) })
const int = (description = ''): Schema => ({ type: 'integer', ...(description ? { description } : {}) })
const yes = (description = ''): Schema => ({ type: 'boolean', ...(description ? { description } : {}) })
const pick = (values: string[], description = ''): Schema => ({ type: 'string', enum: values, ...(description ? { description } : {}) })
const list = (items: Schema | Any, description = ''): Schema => ({ type: 'array', items, ...(description ? { description } : {}) })
/** Every field is required, because strict modes ask for that. What does not apply stays empty. */
const obj = (properties: Record<string, Schema | Any>, description = ''): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false, ...(description ? { description } : {}) })

type O = Record<string, unknown>
const T = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const N = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN)
const L = (v: unknown): O[] => (Array.isArray(v) ? v.filter((x): x is O => !!x && typeof x === 'object' && !Array.isArray(x)) : [])
/** One field of a line. The signs that part a line cannot be in it. */
const F = (v: unknown) => T(v).replace(/\s*\n\s*/g, ' ').replace(/\s*\|\s*/g, ' / ').trim()

/** One line, with everything that a formula needs. */
const G = (v: unknown) => T(v).replace(/\s*\n\s*/g, ' ').trim()

// The content of a text -----------------------------------------------------------

const TEXT = obj({ kind: pick(['text']), text: str('Markdown: paragraphs, headings, lists, tables. Maths in LaTeX between $ signs.') })
const BOX = obj({ kind: pick(['proof', 'example', 'trick', 'deep', 'tip']), title: str('Short title. For a tip a label of 1 to 3 words, such as Shortcut.'), text: str('Markdown with LaTeX between $ signs') })
const PLOT = obj({
  kind: pick(['plot']), title: str(), form: pick(['curves', 'parametric', 'polar', 'surface', 'contour', 'heatmap']), from: num('start of the x axis, or of t'), to: num('its end'), low: num('start of y if there is f(x,y), else 0'), high: num('its end'), xlabel: str(), ylabel: str(), zlabel: str(), xlog: yes(), ylog: yes(),
  curves: list(obj({ f: str('formula: f(x), y(t), r(t) or f(x,y)'), x: str('x(t) if parametric, else empty'), name: str(), dash: yes(), fill: str('"0" shades down to y=0, another number down to that y, empty for no shade'), until: int('number of another curve, counted from 0, to shade the area between them. -1 for none') }), 'at most 4'),
  data: list(obj({ x: str('numbers parted by commas'), y: str('as many numbers, or a formula of x'), name: str(), mode: pick(['markers', 'lines+markers', 'stem']) })),
  points: list(obj({ x: str('number or formula of the sliders'), y: str('number or formula'), name: str() })),
  lines: list(obj({ axis: pick(['x', 'y'], 'x: a vertical line at this x. y: a horizontal one.'), at: str('number or formula of the sliders'), name: str() })),
  sliders: list(obj({ name: str(), value: num(), min: num(), max: num(), step: num(), label: str(), unit: str() }), 'at most 3, empty if it does not move'),
  presets: list(obj({ name: str(), values: list(obj({ slider: str(), value: num() })) })),
})
const DIAGRAM = obj({ kind: pick(['diagram']), title: str(), dir: pick(['right', 'down']), nodes: list(obj({ id: str(), label: str(), strong: yes() })), edges: list(obj({ from: str('id of a node'), to: str('id of a node'), label: str(), dash: yes() })) })
const CHART = obj({ kind: pick(['chart']), title: str(), unit: str(), bars: list(obj({ name: str(), value: num() })) })
const FIG = obj({ kind: pick(['figure']), about: str('short description'), image: int('number of the image'), top: int(), left: int(), bottom: int(), right: int() })
const blocks = (figures: boolean, some: Schema[] = [TEXT, BOX, PLOT, DIAGRAM, CHART]) => list({ anyOf: [...some, ...(figures ? [FIG] : [])] }, 'the content in its order')

const fence = (kind: string, body: string) => `\`\`\`${kind}\n${body}\n\`\`\``
/** Only strict modes keep to the names of the schema. Whatever is meant is shown, and nothing is dropped because of its name. */
const SAME: Record<string, string> = { derivation: 'proof', 'worked example': 'example', 'deep dive': 'deep', deepdive: 'deep', background: 'deep', hint: 'tip', warning: 'tip', shortcut: 'trick', image: 'figure', table: 'text', paragraph: 'text', markdown: 'text', list: 'text' }
const DRAWN = new Set(['plot', 'diagram', 'chart', 'figure']), WORDS = new Set(['text', 'tip', 'trick', 'proof', 'example', 'deep'])
const wordsOf = (b: O): string => { const v = [b.text, b.content, b.body, b.markdown, b.value].find(v => (typeof v === 'string' && v.trim()) || (Array.isArray(v) && v.length)); return Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : wordsOf((x ?? {}) as O))).filter(Boolean).join('\n\n') : T(v) }
function named(b: O): O {
  const k = T(b.kind ?? b.type).toLowerCase().replace(/[_-]+/g, ' ').trim(), kind = SAME[k] ?? k
  return { ...b, kind: DRAWN.has(kind) || WORDS.has(kind) ? kind : 'text', ...(DRAWN.has(kind) ? {} : { text: wordsOf(b) }) }
}
/** A number stays a number, anything else is a formula. */
const place = (v: unknown) => { const n = N(v); return Number.isFinite(n) ? n : T(v) }
/** Numbers parted by commas. A formula has commas only inside of brackets. */
const numbers = (v: unknown) => T(v).replace(/^\s*\[|\]\s*$/g, '').split(/[,;]/).filter(s => s.trim()).map(place)
export function writeBlock(raw: O): string {
  const b = named(raw)
  // A fence inside of a block would end it.
  const text = T(b.text).trim(), inner = text.replace(/^([ \t]*)```/gm, '$1~~~')
  switch (b.kind) {
    case 'text': return text
    case 'tip': return inner && fence('tip', `${T(b.title).trim() ? `**${G(b.title).replace(/[:*]+$/, '')}:** ` : ''}${inner}`)
    case 'proof': case 'example': case 'trick': case 'deep': return inner && fence(b.kind, `${G(b.title) ? `TITLE: ${G(b.title)}\n` : ''}${inner}`)
    case 'plot': {
      const form = T(b.form) || 'curves', range = [b.from, b.to], drawn = L(b.curves), label = (c: O) => ({ name: T(c.name), ...(c.dash === true ? { dash: true } : {}) })
      const curves = form === 'curves' ? drawn.map(c => ({ f: T(c.f), ...label(c), ...(T(c.fill).trim() && Number.isFinite(N(c.fill)) ? { fill: N(c.fill) || true } : {}), ...(N(c.until) >= 0 ? { to: N(c.until) } : {}) })) : []
      const more = form === 'parametric' ? { parametric: drawn.map(c => ({ x: T(c.x), y: T(c.f), t: range, ...label(c) })) } : form === 'polar' ? { polar: drawn.map(c => ({ r: T(c.f), t: range, ...label(c) })) }
        : form !== 'curves' ? { surface: { f: T(drawn[0]?.f), x: range, y: [b.low, b.high], mode: form, zlabel: T(b.zlabel) } } : {}
      const scatter = L(b.data).map(d => { const x = numbers(d.x), y = numbers(d.y); return { x, y: /[a-z]/i.test(T(d.y)) && y.length !== x.length ? T(d.y) : y, name: T(d.name), mode: d.mode } })
      const vars = L(b.sliders).map(v => ({ name: T(v.name), value: v.value, min: v.min, max: v.max, ...(N(v.step) > 0 ? { step: v.step } : {}), ...(T(v.label) ? { label: v.label } : {}), ...(T(v.unit) ? { unit: v.unit } : {}) }))
      return fence('plot', JSON.stringify({ title: T(b.title), ...(form === 'curves' ? { x: range } : {}), xlabel: T(b.xlabel), ylabel: T(b.ylabel), curves, ...more, ...(scatter.length ? { scatter } : {}), points: L(b.points).map(p => ({ x: place(p.x), y: place(p.y), name: T(p.name) })), lines: L(b.lines).map(l => ({ [l.axis === 'y' ? 'y' : 'x']: place(l.at), name: T(l.name) })),
        ...(b.xlog === true ? { xlog: true } : {}), ...(b.ylog === true ? { ylog: true } : {}), ...(vars.length ? { vars } : {}), ...(L(b.presets).length ? { presets: L(b.presets).map(p => ({ name: T(p.name), values: Object.fromEntries(L(p.values).map(v => [T(v.slider), v.value])) })) } : {}) }))
    }
    case 'diagram': return fence('diagram', JSON.stringify({ title: T(b.title), dir: b.dir, nodes: L(b.nodes).map(n => ({ id: T(n.id), label: T(n.label), ...(n.strong === true ? { strong: true } : {}) })), edges: L(b.edges).map(e => ({ from: T(e.from), to: T(e.to), ...(T(e.label) ? { label: e.label } : {}), ...(e.dash === true ? { dash: true } : {}) })) }))
    case 'chart': return fence('chart', JSON.stringify({ title: T(b.title), ...(T(b.unit) ? { unit: ' ' + T(b.unit).trim() } : {}), bars: L(b.bars) }))
    case 'figure': return [b.image, b.top, b.left, b.bottom, b.right].every(n => Number.isFinite(N(n))) ? `![${G(b.about).replace(/[[\]]/g, '')}](fig:${b.image}:${b.top},${b.left},${b.bottom},${b.right})` : ''
  }
  return ''
}
const body = (v: unknown) => (Array.isArray(v) ? v : [v]).flatMap((x): O[] => (typeof x === 'string' ? [{ kind: 'text', text: x }] : x && typeof x === 'object' && !Array.isArray(x) ? [x as O] : [])).map(writeBlock).filter(Boolean).join('\n\n')

// The tasks -----------------------------------------------------------------------

export interface Shape { /** Short name of the schema. */ name: string; schema: Schema; /** The last words of the task: what goes into which field. */ ask: string; /** `whole`: nothing is missing at the end. */ write: (o: O, whole: boolean) => string }
const done = (whole: boolean) => (whole ? '\n=== END ===' : '')
const PAGES = (what: string) => list(obj({ [what]: int(`number of the ${what}`), from: int('first page'), to: int('last page') }), 'empty if it has none')
const pagesOf = (t: O, what: string) => L(t.pages).map(p => `PAGES | ${N(p[what])} | ${N(p.from)}-${N(p.to)}`)
const WHOLE = 'Give content only, never layout, HTML or program code for the page: the app decides how it looks.'
const KINDS = `Content comes as a list of blocks, in the order in which it is read. Kinds of blocks:
- text: ordinary paragraphs, headings, lists and tables. Put as much as belongs together into one block.
- proof: a proof or derivation, every step with its reason. example: a concrete case, calculated completely. trick: a trick for calculating or remembering. deep: background beyond the lecture that can be skipped.
- tip: helps to remember, to calculate faster, to check a result or to avoid a trap in an exam. Only tips that are specific to this topic.
- plot: functions, curves, surfaces and data. Choose the form that shows the idea best, not always a curve of x. form "curves": f(x). "parametric": x(t) and y(t), for orbits, trajectories, phase portraits, ellipses. "polar": the radius r(t) at the angle t in radians. For one function f(x,y), such as a loss landscape, a saddle or a joint density: "surface" shows its shape in 3D, "contour" its level lines and minima, "heatmap" a strength over a plane.
  Formulas use only their variables, the sliders, numbers, pi, e, + - * / ^, comparisons and these functions: sin cos tan exp ln log2 log10 sqrt abs max min tanh sigmoid relu step if(condition,a,b). Write every product with *, like x*y. Never "y =", never LaTeX. Up to 3 sliders make every form interactive. The name of a slider is a word like mu, sigma, lr or a, never x, y, t, e, pi or a function, and the formulas and places may use it as a number.
  "data" are single points, alone or together with curves, usually empty: "markers" for samples or a regression, "stem" for a sequence, a sampled signal or a discrete distribution. Never invent data that looks like a real measurement: say in the title that it is an example. "xlog" and "ylog" make an axis logarithmic, for growth over many orders of magnitude, power laws or learning rates. Its range must be above 0.
- diagram: steps, parts, states or dependencies, 3 to 10 nodes with labels of 1 to 5 words. chart: a few numbers next to their names, as bars, never values over time or of a formula.
Use a visual only where it shows something that is hard to say in words: the shape of a function, a landscape, a comparison, a process, a structure. It must be correct and fit the text around it. Labels and titles of visuals are plain text without LaTeX.`
const FIGURES = '- figure: a diagram, plot, circuit, drawing or photo cut out of an image. The box goes from 0 to 1000, measured from the top left, and includes all labels of the figure. Never use it for text, formulas or tables: write those out.'

const SECTION: Record<string, string> = { IDEA: 'idea', EXPLANATION: 'explanation', FORMULAS: 'formulas', EXAMPLE: 'example', MISTAKES: 'mistakes', CARDS: 'cards' }

/** The schema of a task. null: its answer is a plain text for the person, such as a hint, and has no parts. */
export function shapeOf(a: Ask): Shape | null {
  const figures = a.labels.length > 0
  switch (a.mode) {
    case 'check': return { name: 'check', ask: 'marks: an empty list if there are none. line: the number on the badge beside that line.', write: o => JSON.stringify(o),
      schema: obj({ score: num(), summary: str('one or two sentences'), good: list(str()), wrong: list(obj({ what: str(), fix: str() })), marks: list(obj({ image: int(), line: int('number on the badge'), kind: pick(['wrong', 'good']), note: str('short correction or praise') })) }) }
    case 'plan': return { name: 'plan', ask: 'existing: 0 for a new topic. To add material to an existing topic T3, set it to 3 and leave title and summary empty. summary: one sentence that says what the student can do afterwards. problems: codes like "P12". A topic can have several entries in pages.',
      schema: obj({ topics: list(obj({ existing: int(), title: str(), summary: str(), pages: PAGES('file'), problems: list(str()) })) }),
      write: o => L(o.topics).flatMap(t => [`TOPIC | ${N(t.existing) > 0 ? `T${N(t.existing)}` : `${F(t.title)} | ${F(t.summary)}`}`, ...pagesOf(t, 'file'), ...(Array.isArray(t.problems) && t.problems.length ? [`PROBLEMS | ${t.problems.map(T).join(', ')}`] : [])]).join('\n') }
    case 'outline': return { name: 'outline', ask: 'course: short name of the course. summary: one sentence that says what the student can do afterwards. search: English search phrase of 1 to 5 words that finds the best encyclopedia article' + (a.base === 'paper' || a.base === 'video' ? ', only for background topics, else empty. pages: at most 14 per topic, empty for background topics.' : ' for this topic. pages: always empty.'),
      schema: obj({ course: str(), topics: list(obj({ title: str(), summary: str(), search: str(), pages: PAGES('source') })) }),
      write: o => [`COURSE | ${F(o.course)}`, ...L(o.topics).flatMap(t => [`TOPIC | ${F(t.title)} | ${F(t.summary)}${F(t.search) ? ` | ${F(t.search)}` : ''}`, ...pagesOf(t, 'source')])].join('\n') }
    case 'sort': return { name: 'sort', ask: 'course: short name of the course. file: like F1. belongs: the sheet of a solution, hint or supplement, like F1 or S4, else empty. title: short and clear, for example "Exercise 3 Linear Regression" or "Klausur SS23". One entry for every file.',
      schema: obj({ course: str(), files: list(obj({ file: str(), kind: pick(['lecture', 'exercise', 'exam', 'solution', 'hint', 'supplement', 'other']), belongs: str(), title: str() })) }),
      write: o => [`COURSE | ${F(o.course)}`, ...L(o.files).map(f => `${F(f.file)} | ${T(f.kind)} | ${F(f.belongs) || '-'} | ${F(f.title)}`)].join('\n') }
    case 'pages': return { name: 'pages', ask: 'links: the numbers of the chosen links, like L4, the best first. Empty if none fits.', schema: obj({ links: list(str()) }), write: o => (Array.isArray(o.links) ? o.links.map(l => F(l)).join('\n') : '') || 'NONE' }
    case 'split': return { name: 'split', ask: 'One entry per problem, in their order. label: the number as printed, without words like "Problem". title: 2 to 7 words in the language of the file. points: 0 if none are given. line: the number of the line in which the heading or number of the problem stands. If the problem starts on an image, line is 0, image is the number of the image and height the height of the heading, from 0 at the top to 1000 at the bottom. If the file is only one problem, give one entry.',
      schema: obj({ problems: list(obj({ label: str(), title: str(), points: num(), line: int(), image: int(), height: int() })) }),
      write: o => L(o.problems).map(p => `P | ${F(p.label)} | ${F(p.title) || '-'} | ${N(p.points) > 0 ? N(p.points) : '-'} | ${N(p.line) > 0 ? `L${N(p.line)}` : `IMAGE ${N(p.image)} @ ${N(p.height)}`}`).join('\n') }
    case 'practice': return { name: 'practice', ask: `${a.base === 'variant' ? 'problems: exactly one. ' : ''}title: 2 to 6 words. points: ${a.base === 'variant' && a.points ? 'as in the original' : a.base === 'exam' ? 'as THE PLAN OF THE EXAM says' : 'between 2 and 15, by the amount of work'}.`,
      schema: obj({ problems: list(obj({ title: str(), points: int(), problem: str('Markdown with LaTeX between $ signs'), solution: str('Markdown with LaTeX between $ signs') })) }),
      write: (o, whole) => L(o.problems).map((p, i) => `=== PROBLEM ${i + 1} ===\nTITLE: ${G(p.title)}\nPOINTS: ${N(p.points) || ''}\n${T(p.problem)}${p.solution === undefined ? '' : `\n=== SOLUTION ${i + 1} ===\n${T(p.solution)}`}`).join('\n') + done(whole) }
    case 'fingerprint': return { name: 'fingerprint', ask: 'styles: shares in percent, together 100. topics and topic: codes like "T3", or a short name if the material lists no topics. combos: only topics that meet in one problem. Lists stay empty if the exams show nothing of the kind.',
      schema: obj({ styles: obj({ proof: int(), calculation: int(), concept: int(), trick: int() }), habits: list(str()), traps: list(obj({ title: str('2 to 6 words'), text: str() })), combos: list(obj({ topics: list(str()), text: str() })), phrases: list(str('exact quote')), likely: list(obj({ topic: str(), level: pick(['high', 'medium']), why: str() })) }),
      write: o => [...Object.entries((o.styles ?? {}) as O).map(([k, v]) => `STYLE | ${k} | ${N(v)}`), ...(Array.isArray(o.habits) ? o.habits.map(h => `HABIT | ${G(h)}`) : []), ...L(o.traps).map(t => `TRAP | ${F(t.title)} | ${G(t.text)}`),
        ...L(o.combos).map(c => `COMBO | ${(Array.isArray(c.topics) ? c.topics : []).map(t => F(t).replace(/[,;]/g, ' ')).join('; ')} | ${G(c.text)}`), ...(Array.isArray(o.phrases) ? o.phrases.map(p => `PHRASE | ${G(p)}`) : []), ...L(o.likely).map(l => `LIKELY | ${F(l.topic)} | ${T(l.level)} | ${G(l.why)}`)].join('\n') }
    case 'quiz': return { name: 'quiz', ask: 'options: only for ONE and MANY, each with right true or false, else empty. answer: for TRUE "true" or "false", for NUMBER the number, for WORD every way to write the term. Empty for ONE and MANY.',
      schema: obj({ questions: list(obj({ type: pick(['ONE', 'MANY', 'TRUE', 'NUMBER', 'WORD']), question: str('Markdown with LaTeX between $ signs'), options: list(obj({ text: str(), right: yes() })), answer: list(str()), why: str() })) }),
      write: (o, whole) => L(o.questions).map((q, i) => {
        const choice = q.type === 'ONE' || q.type === 'MANY', options = L(q.options), A = (n: number) => String.fromCharCode(65 + n)
        const answer = choice ? options.flatMap((x, n) => (x.right === true ? [A(n)] : [])).join(', ') : (Array.isArray(q.answer) ? q.answer : [q.answer]).map(F).filter(Boolean).join(' | ')
        return `=== QUESTION ${i + 1} ===\nTYPE: ${T(q.type)}\n${T(q.question).trim()}${choice ? options.map((x, n) => `\n${A(n)}) ${G(x.text)}`).join('') : ''}\nANSWER: ${answer}\nWHY: ${T(q.why).trim()}`
      }).join('\n') + done(whole) }
    case 'steps': return { name: 'steps', ask: `${KINDS}\n\nread: the piece to read, as blocks. options: only for ONE and MANY, each with right true or false and "said", the sentence to whoever chose it. Else empty. answer: for TRUE "true" or "false", for NUMBER the number, for WORD every way to write the term. Empty for ONE and MANY. A checkpoint is an entry of steps in its place, with an empty read and in covers the subtopics that it connects. covers is empty for a step.`,
      schema: obj({ steps: list(obj({ title: str(), read: blocks(false), covers: list(str()), questions: list(obj({ type: pick(['ONE', 'MANY', 'TRUE', 'NUMBER', 'WORD']), question: str(), options: list(obj({ text: str(), right: yes(), said: str() })), answer: list(str()), hint: str(), why: str() })) })), takeaway: str() }),
      write: (o, whole) => {
        let n = 0, step = 0, point = 0
        const all = L(o.steps), takeaway = G(o.takeaway)
        return all.map((s, i) => {
          const read = body(s.read), covers = (Array.isArray(s.covers) ? s.covers : []).map(x => F(x).replace(/;/g, ',')).filter(Boolean), isPoint = !read && covers.length > 0
          // An answer that broke off inside of a checkpoint: its last question may be half.
          const questions = isPoint && !whole && !takeaway && i === all.length - 1 ? L(s.questions).slice(0, -1) : L(s.questions)
          const head = isPoint ? `=== CHECKPOINT ${++point} ===\nTITLE: ${G(s.title)}\nCOVERS: ${covers.join('; ')}` : `=== STEP ${++step} ===\nTITLE: ${G(s.title)}\n${read}`
          return head + questions.map(q => {
            const choice = q.type === 'ONE' || q.type === 'MANY', options = L(q.options), A = (k: number) => String.fromCharCode(65 + k)
            const answer = choice ? options.flatMap((x, k) => (x.right === true ? [A(k)] : [])).join(', ') : (Array.isArray(q.answer) ? q.answer : [q.answer]).map(F).filter(Boolean).join(' | ')
            return `\n=== QUESTION ${++n} ===\nTYPE: ${T(q.type)}\n${T(q.question).trim()}${choice ? options.map((x, k) => `\n${A(k)}) ${G(x.text)}`).join('') : ''}\nANSWER: ${answer}\nWHY: ${T(q.why).trim()}\nHINT: ${G(q.hint)}${choice ? options.map((x, k) => (G(x.said) ? `\nIF ${A(k)}: ${G(x.said)}` : '')).join('') : ''}`
          }).join('')
        }).join('\n') + (takeaway ? `\nTAKEAWAY: ${takeaway}` : '') + done(whole) } }
    // Every line of code is a text of its own. A line break inside of a text could be read as the start of a LaTeX command, such as \nu.
    case 'notebook': return { name: 'notebook', ask: 'title: 2 to 7 words. cells: in their order. kind text: "text" has the Markdown, and "code" is an empty list. kind code: "code" has the Python program that the student runs, as a list with one entry for every line, with its spaces at the start and an empty entry for an empty line, and "text" is empty. The code belongs to the content.',
      schema: obj({ title: str(), cells: list(obj({ kind: pick(['text', 'code']), text: str('Markdown with LaTeX between $ signs'), code: list(str('one line of Python')) })) }),
      write: (o, whole) => { const cells = L(o.cells).map(c => (c.kind === 'code' ? `=== CODE ===\n${Array.isArray(c.code) ? c.code.map(T).join('\n') : T(c.code)}` : `=== TEXT ===\n${T(c.text).trim()}`)); return cells.length ? `TITLE: ${G(o.title)}\n${cells.join('\n')}${done(whole)}` : '' } }
    case 'extras': return { name: 'extras', ask: `${KINDS}\n\nadd: one entry per place. after: the number of the paragraph after which it comes. block: a tip, plot, diagram or chart.`,
      schema: obj({ add: list(obj({ after: int(), block: { anyOf: [BOX, PLOT, DIAGRAM, CHART] } })) }),
      write: (o, whole) => L(o.add).map(x => `=== AFTER ${N(x.after)} ===\n${writeBlock((x.block ?? {}) as O)}`).join('\n') + done(whole) }
    case 'draw': return { name: `draw-${a.kind === 'diagram' ? 'diagram' : 'plot'}`, ask: `${KINDS}\n\ndrawing: one ${a.kind === 'diagram' ? 'diagram' : 'plot'} about the selected text. Show the one thing that helps most to understand it. Titles and labels are in ${languageName(a.lang)}. possible: false if it cannot be shown correctly in this form.`,
      schema: obj({ possible: yes(), drawing: a.kind === 'diagram' ? DIAGRAM : PLOT }), write: o => (o.possible === false ? 'NONE' : writeBlock((o.drawing ?? {}) as O)) }
    case 'translate': return { name: 'translate', ask: 'texts: every text in the same order, with its number.',
      schema: obj({ texts: list(obj({ number: int(), translation: str() })) }), write: (o, whole) => L(o.texts).map(t => `=== ${N(t.number)} ===\n${T(t.translation)}`).join('\n') + done(whole) }
    case 'watch': return { name: 'watch', ask: 'start: where the section starts, counted from the start of the whole video, as minutes:seconds. notes: Markdown with LaTeX between $ signs.',
      schema: obj({ sections: list(obj({ start: str(), title: str(), notes: str() })) }), write: (o, whole) => L(o.sections).map(s => `=== ${F(s.start)} | ${F(s.title).replace(/=/g, '')} ===\n${T(s.notes)}`).join('\n') + done(whole) }
    case 'typeset': return { name: figures ? 'typeset' : 'typeset-text', ask: `number: the number that the problem has in the material. Problem and solution are lists of blocks: text for everything that is written${figures ? ', figure for what is drawn' : ''}.\n${FIGURES}\n${a.hasSolution ? 'solution: the official solution, empty if it is not there.' : 'solution: always empty.'}`,
      schema: obj({ problems: list(obj({ number: int(), problem: blocks(true, [TEXT]), solution: blocks(true, [TEXT]) })) }),
      write: (o, whole) => L(o.problems).map(p => `=== PROBLEM ${N(p.number)} ===\n${body(p.problem)}${a.hasSolution && p.solution !== undefined ? `\n=== SOLUTION ${N(p.number)} ===\n${body(p.solution) || 'none'}` : ''}`).join('\n') + done(whole) }
    case 'lesson': {
      if (a.stage === 'plan' && a.depth && a.depth !== 'short') return { name: 'parts', ask: `parts: ${DEPTHS[a.depth].range}, there must be at least ${DEPTHS[a.depth].least} of them. title: 2 to 7 words. covers: 1 to 3 sentences. ${a.pages ? 'pages: the numbers of its pages, like 2, 3, 4. skip: pages that belong to no part.' : 'pages and skip: always empty.'} search: English search phrase of 1 to 5 words that finds the best encyclopedia or textbook article for this part.`,
        schema: obj({ parts: list(obj({ title: str(), covers: str(), pages: list(int()), search: str() })), skip: list(int()) }),
        write: o => { const P = (v: unknown) => (Array.isArray(v) ? v.map(N).filter(n => n > 0).map(n => `#${n}`).join(', ') : ''); return [...L(o.parts).map((p, i) => `PART ${i + 1} | ${F(p.title)} | ${F(p.covers)} | ${P(p.pages) || '-'} | ${F(p.search)}`), ...(P(o.skip) ? [`SKIP | ${P(o.skip)}`] : [])].join('\n') } }
      const kinds = `${KINDS}${figures ? '\n' + FIGURES : ''}`
      if ((a.stage === 'part' || a.stage === 'more') && a.depth && a.depth !== 'short') return { name: figures ? 'part' : 'part-text', ask: `${kinds}\n\ncontent: the text, without the title of the part.`, schema: obj({ content: blocks(figures) }), write: (o, whole) => `=== PART ===\n${body(o.content)}${done(whole)}` }
      const all = Object.keys(SECTION), only = Array.isArray(a.only) ? all.filter(s => a.only!.includes(s)) : [], want = only.length ? only : all, texts = want.filter(s => s !== 'CARDS')
      const CARD = list(obj({ q: str('question'), a: str('short answer') }))
      return { name: `lesson${figures ? '' : '-text'}${want.length < all.length ? '-' + want.map(w => w[0]).join('') : ''}`, ask: `${kinds}\n\n${texts.length ? `sections: ${texts.map(s => SECTION[s]).join(', ')}, each once and in this order.` : ''}${want.includes('CARDS') ? ' cards: the self-test questions with their answers.' : ''}`,
        // One list for all sections. A schema that describes the blocks for each of them would be too large.
        schema: obj({ ...(texts.length ? { sections: list(obj({ section: pick(texts.map(s => SECTION[s])), content: blocks(figures) })) } : {}), ...(want.includes('CARDS') ? { cards: CARD } : {}) }),
        // Only what has begun gets its heading. The last one is half if the answer broke off, and that is noticed by the missing end.
        write: (o, whole) => [...texts.flatMap(s => { const own = (Array.isArray(o.sections) ? L(o.sections) : Object.entries((o.sections ?? {}) as O).map(([section, content]): O => ({ section, content }))).filter(x => T(x.section).toLowerCase().trim() === SECTION[s] && x.content !== undefined); return own.length ? [`=== ${s} ===\n${own.map(x => body(x.content)).join('\n\n')}`] : [] }),
          ...(o.cards !== undefined ? [`=== CARDS ===\n${L(o.cards).filter(c => T(c.q) && T(c.a)).map(c => `Q: ${G(c.q)}\nA: ${T(c.a).trim()}`).join('\n\n')}`] : [])].join('\n') + done(whole) }
    }
  }
  return null
}
export const RULE = WHOLE
/** Tasks that keep the language of what they read, or say themselves which one they mean. */
export const OWN_LANGUAGE = new Set(['split', 'typeset', 'translate', 'watch', 'check', 'draw'])

/** The schema as the APIs of the providers want it. */
export const wrapped = (s: Shape) => ({ type: 'json_schema', json_schema: { name: s.name.replace(/\W/g, '_'), strict: true, schema: s.schema } })
