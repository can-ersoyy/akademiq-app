import { piecesOf, prompt, structured, type Ask } from '../../worker/prompts'
import { readLoose } from '../../worker/json'
import { shapeOf, type Shape } from '../../worker/shapes'
import { clean } from './answers'
import { boxed } from './boxes'
import { ApiError } from './apierror'

/*
 * The chatbot of the person, by copy and paste. It is one more model that can be chosen for a task: the same prompt and the
 * same schema as for every other one, but the person carries them to any chatbot and brings the answer back. Nothing here
 * ever talks to that chatbot, and no key is needed.
 */
/** Its name in the lists of models. The server never sees it. */
export { PASTE } from './own'
/** Stands below what it wrote. */
export const PASTE_NAME = 'your own chatbot'

/** Tasks whose answer is a plain text get a form with one field, so that every answer comes back in a block that can be copied exactly. */
const PLAIN: Shape = { name: 'text', ask: 'text: the whole answer, in Markdown with LaTeX between $ signs.', schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false }, write: o => (typeof o.text === 'string' ? o.text : '') }
const shapeFor = (a: Ask) => shapeOf(a) ?? PLAIN
/** The text of the pages goes along anyway, so a chapter can do without their pictures. Everything else needs them. */
export const canSkipPictures = (a: Ask) => a.mode === 'lesson'
/** A box ends with its section. Questions and cards have none. */
const bySection = (t: string) => { const p = t.split(/^(=== .+ ===)$/m); return p.map((x, i) => (i % 2 || !x.trim() || /^=== (?:QUESTION|CHECKPOINT|CARDS|END)/.test(p[i - 1] ?? '') ? x : `${i ? '\n' : ''}${boxed(x)}${i < p.length - 1 ? '\n' : ''}`)).join('').trim() }
/** Tasks whose texts can have boxes. */
const BOXED = new Set<Ask['mode']>(['lesson', 'steps', 'explain', 'chat'])
const OWN_BLOCKS = 'Every proof, derivation, worked example, trick, tip and deep dive is a block of its own in the list, with its own "kind" from the schema. Never write one inside of a "text" block, neither under a heading like "Proof" nor after a bold word. Between two of them there is a "text" block that leads on. Use exactly the field names of the schema.'
const LAST = 'IMPORTANT FOR YOUR ANSWER: It is read by an app. Give the complete JSON object in one code block that begins with ```json, and write nothing before or after it. Write it here in the chat, not in a canvas, document or file. Do not shorten anything and leave no placeholders.'

export const PAGES_FILE = 'pages.pdf', PROMPT_FILE = 'START-HERE.txt', ZIP_FILE = 'akademiq - do the task in START-HERE.zip'
/** Goes along as the message, for chatbots that do nothing with a file alone. */
export const doIt = (as: 'files' | 'zip') => `${as === 'zip' ? 'Open the ZIP and do' : 'Do'} the task in the file ${PROMPT_FILE.replace('.txt', '')}. Answer only in the form that it asks for.`
/** Without a message, chatbots like to describe a file instead of doing what it says. */
const FIRST = `This text is my message to you. I uploaded it as a file because it is long, and may have sent it without any other words. Do the whole task below now. Do not describe or summarise the files, and do not ask what to do with them.`
/** Everything that the chatbot has to know, as one text. */
export function pastePrompt(ask: Ask, pictures: number, /** How it travels: as the message itself, as a text file beside the PDF with the pages, or both in a ZIP. */ as: 'text' | 'files' | 'zip' = 'text'): string {
  const zipped = as === 'zip'
  const a = pictures ? ask : { ...ask, labels: [] }, shape = shapeFor(a), schema = `The schema:\n${JSON.stringify(shape.schema)}`
  const words = shape === PLAIN ? `${prompt(a)}\n\nYOUR ANSWER is one JSON object in the given schema, and nothing else. Inside of JSON every backslash is written twice, so LaTeX looks like "$\\\\frac{a}{b}$".\n${shape.ask}\n${schema}` : `${structured(a, shape)}\n${schema}`
  const file = pictures ? `The images are the pages of ${zipped ? `${PAGES_FILE}, which is in the same ZIP. Open it and look at every page` : as === 'files' ? 'the PDF that I uploaded together with this file' : 'the attached PDF'}: page 1 of the PDF is IMAGE 1${pictures > 1 ? `, and so on up to IMAGE ${pictures}` : ''}. If ${zipped ? 'you cannot open it' : 'no PDF is attached'}, say only that it is missing.` : ''
  return [...(as === 'text' ? [] : [FIRST]), ...piecesOf<null>(a, Array.from({ length: pictures }, () => null), undefined, words).flatMap(p => ('text' in p ? [p.text] : [])), file, a.mode === 'lesson' || a.mode === 'steps' ? OWN_BLOCKS : '', LAST].filter(Boolean).join('\n\n')
}

export type Reading =
  /** Everything is there. `text` is in the form in which every other answer comes. */
  | { is: 'whole' | 'cut'; text: string; value: Record<string, unknown> }
  /** none: no answer in it. other: the answer to something else. */
  | { is: 'none' | 'other' }
/** What stands inside of the code block, or the text from the first bracket on. */
const inner = (s: string) => { const at = s.search(/```(?:json)?[ \t]*\r?\n?\s*[{[]/); return at < 0 ? s.slice(Math.max(0, s.indexOf('{'))) : s.slice(at).replace(/^```(?:json)?\s*/, '') }
/** Reads a pasted answer. Text around it does not matter. */
export function readPasted(ask: Ask, pictures: number, pasted: string): Reading {
  const shape = shapeFor(pictures ? ask : { ...ask, labels: [] }), at = pasted.indexOf('{')
  const got = at < 0 ? undefined : readLoose(inner(pasted.replace(/\u00a0/g, ' ')))
  if (!got?.value || typeof got.value !== 'object' || Array.isArray(got.value)) return { is: 'none' }
  const value = got.value as Record<string, unknown>, fields = shape.schema.required ?? []
  // Require the first field or at least one expected field so truncated out-of-order answers are still recognised.
  if (got.whole ? fields.some(f => !(f in value)) : fields.length > 0 && !fields.some(f => f in value)) return { is: 'other' }
  const raw = shape.write(value, got.whole).trim(), text = BOXED.has(ask.mode) ? bySection(raw) : raw
  if (!text.replace(/^=== END ===$/m, '').trim()) return { is: got.whole ? 'other' : 'none' }
  return { is: got.whole ? 'whole' : 'cut', text, value }
}
/** Puts the rest behind an answer that broke off. Chatbots like to repeat the last words, or begin again. */
export function joinPasted(ask: Ask, pictures: number, had: string, rest: string): string {
  if (!had || readPasted(ask, pictures, rest).is === 'whole') return rest
  const a = inner(had).replace(/\r?\n```[\s\S]*$/, ''), block = /```(?:json)?[ \t]*\r?\n([\s\S]*?)(?:\n?```|$)/.exec(rest), b = block ? block[1] : rest.replace(/^[\r\n]+/, '')
  for (let n = Math.min(600, a.length, b.length); n >= 6; n--) if (a.endsWith(b.slice(0, n))) return a + b.slice(n)
  return a + b
}
export const goOn = (had: string) => `Your answer stopped before its end. Go on at exactly the character where it stopped, in one code block, without repeating anything and without a comment. Its last characters were:\n${inner(had).replace(/\r?\n```[\s\S]*$/, '').slice(-120)}`
export const AGAIN = 'The app could not read your last answer. Give the complete answer once more: one JSON object in the schema from the task, in one code block that begins with ```json, and nothing else.'

/** The answer as something that a person can look over before it is saved. Whatever would give away how to answer a question stays hidden. */
export const forEyes = (text: string, mode?: Ask['mode']) => (mode === 'quiz' || mode === 'steps' ? text.replace(/^(?:TYPE|TITLE|HINT|IF [A-H]|ANSWER): .*\n?/gm, l => (l.startsWith('TITLE') ? `**${l.slice(7).trim()}**\n\n` : '')).replace(/^WHY:[\s\S]*?(?=^=== |^TAKEAWAY|(?![\s\S]))/gm, '').replace(/^([A-H])\) /gm, '- $1) ')
  : mode === 'practice' ? text.replace(/^=== SOLUTION \d+ ===$[\s\S]*?(?=^=== |(?![\s\S]))/gm, '').replace(/^TITLE: (.*)$/gm, '**$1**\n').replace(/^POINTS: .*\n?/gm, '') : mode === 'adapt' ? text.replace(/^=== ANSWER ===[\s\S]*/m, '') : text).replace(/^=== END ===$/m, '').replace(/^=== (.+?) ===$/gm, (_, s: string) => `### ${s.charAt(0)}${s.slice(1).toLowerCase()}`).replace(/!\[([^\]]*)\]\(fig:[^)]*\)/g, (_, s: string) => `[picture: ${s || 'from the pages'}]`).trim()

const NAMES: Partial<Record<Ask['mode'], string>> = { quiz: 'Quiz', practice: 'Practice problems', lesson: 'Topic', steps: 'Lesson', notebook: 'Notebook', outline: 'Topics', hint: 'Hint', solve: 'Solution', rework: 'Passage', explain: 'Explanation', simplify: 'Easier words', adapt: 'Tailored notes', fingerprint: 'Exam analysis' }
const STAGES: Record<string, string> = { plan: 'plan of the parts', part: 'one of its parts', more: 'more for a part', whole: 'everything at once', check: 'checking the answers' }
export const taskName = (a: Ask) => `${a.base === 'variant' ? 'Similar exercise' : NAMES[a.mode] ?? 'AI task'}${a.title ? `: ${a.title}` : ''}${a.stage ? `, ${STAGES[a.stage] ?? a.stage}` : ''}`

/*
 * Whether explaining, simplifying and fixing a passage goes to the own chatbot. These start with one tap, so there is no
 * moment to choose a model. It is remembered on this device.
 */
const PLACE = 'akademiq-chatbot'
const place = () => {
  let id = 'local'
  try { id = (JSON.parse(localStorage.getItem('akademiq-user') ?? 'null') as { id?: string } | null)?.id ?? id } catch { /* not signed in */ }
  return { id, key: `${PLACE}:${id}` }
}
let at = '', always: boolean | undefined
const heard = new Set<() => void>()
export const chatbotOn = () => {
  if (typeof localStorage === 'undefined') return false
  const { id, key } = place()
  if (key !== at || always === undefined) {
    at = key
    try {
      const v = localStorage.getItem(key)
      always = v !== null ? v === '1' : id === 'local' ? localStorage.getItem(PLACE) === '1' : false
    } catch { always = false }
  }
  return always
}
export const onChatbot = (f: () => void) => { heard.add(f); return () => { heard.delete(f) } }
export function setChatbot(on: boolean) {
  const { id, key } = place()
  at = key; always = on
  try {
    if (on) localStorage.setItem(key, '1')
    else { localStorage.removeItem(key); if (id === 'local') localStorage.removeItem(PLACE) }
  } catch { /* it then lasts until the app is closed */ }
  heard.forEach(f => f())
}

/** A single-round topic with many page images can exceed chatbot upload or context limits. */
export const isLargeWholeLesson = (a: Ask, pics: number) => a.mode === 'lesson' && a.stage === 'whole' && pics > 20

// The window ------------------------------------------------------------------------

export interface Job { id: number; ask: Ask; images: string[]; done: (r: Extract<Reading, { text: string }>) => void; stop: () => void }
let jobs: Job[] = [], last = 0
/** What an answer was just used for. A long topic asks for the next one right after it. */
let used = ''
const nameFor = (a: Ask) => `${a.mode}/${a.title}`
const hadKey = (a: Ask) => `akademiq-paste-had:${nameFor(a)}`
export const savedHad = (a: Ask) => { try { return sessionStorage.getItem(hadKey(a)) ?? '' } catch { return '' } }
export const saveHad = (a: Ask, had: string) => { try { if (had) sessionStorage.setItem(hadKey(a), had); else sessionStorage.removeItem(hadKey(a)) } catch { /* private mode or full */ } }
export const clearHad = (a: Ask) => { try { sessionStorage.removeItem(hadKey(a)) } catch { /* private mode */ } }
export const follows = (j: Job) => used === nameFor(j.ask)
const subs = new Set<() => void>()
const set = (next: Job[]) => { jobs = next; subs.forEach(f => f()) }
/** The one that the person works on. The others wait behind it. */
export const pasteJob = () => jobs[0]
export const pasteQueueCount = () => jobs.length
export const onPasteJob = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

/** Waits until the person brings the answer. */
export function askPaste(ask: Ask, images: string[]): Promise<Record<string, unknown>> {
  // A chatbot gets files and text here, but no part of a video.
  if (ask.mode === 'watch') return Promise.reject(new ApiError('refused', 400))
  return new Promise((yes, no) => {
    const id = ++last, end = () => set(jobs.filter(j => j.id !== id))
    set([...jobs, { id, ask, images, stop: () => { clearHad(ask); used = ''; end(); no(new ApiError('pasteclosed', 500)) }, done: r => {
      clearHad(ask); used = nameFor(ask); end()
      setTimeout(() => { if (used === nameFor(ask)) used = '' }, 60_000)
      const cut = r.is === 'cut'
      try { yes(ask.mode === 'check' ? { ...clean(JSON.stringify(r.value), ask.exam ? Number(ask.points) : 5, ask.labels), model: PASTE_NAME } : { text: r.text, model: PASTE_NAME, cut, ...(cut ? { why: 'MAX_TOKENS' } : {}) }) } catch { no(new ApiError('unusable', 502)) }
    } }])
  })
}
