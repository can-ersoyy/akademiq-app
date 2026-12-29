import { askHealed, askLocalHealed } from './heal'
import { orCloud } from './loop'
import { aiError } from './check'
import { problemsOf } from './course'
import * as db from './db'
import { languageName } from './languages'
import type { By } from './local'
import { newId } from '../pen/ink'
import { note } from './log'
import { syncSoon } from './sync'
import { answerLang } from './translate'
import { gather, linked, noted, readAnswer, type Spot } from './tutor'
import { cleanVisuals } from './visuals'
import type { ChatMessage, ChatRec } from './types'

/** How aka helps. In all but the first, the answer is not simply given. */
export const MODES = {
  direct: { name: 'Direct', about: 'Answers your question.' },
  guided: { name: 'Guided', about: 'Leads you there in small steps, without giving the answer away.' },
  socratic: { name: 'Socratic', about: 'Only asks questions, so that you find it out yourself.' },
} as const
export type Mode = keyof typeof MODES
export const setMode = (courseId: string, mode: Mode) => change(courseId, () => ({ mode }))
const SMALL: Record<Mode, string> = { direct: '', guided: ' Do not give the answer or the result away. Explain only the next small step and end with one question about it.', socratic: ' Never explain and never give the answer. Reply only with one or two short questions that lead the student to it.' }

/** The chat with aka, the helper of a course. It goes on while the person looks at another page. */
export interface ChatState { open: boolean; /** A piece of text that the next question is about. */ quote: string; /** Courses in which an answer is on its way. */ busy: string[]; /** Course and what went wrong there. */ error: { courseId: string; text: string; /** Until then, asking again is of no use. */ until?: number } | null; /** Courses with an answer that nobody has seen. */ fresh: string[] }
let now: ChatState = { open: false, quote: '', busy: [], error: null, fresh: [] }
const subs = new Set<() => void>()
export const chatState = () => now
export const onChat = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (c: Partial<ChatState>) => { now = { ...now, ...c }; subs.forEach(f => f()) }
/** Long passages are cut, but never inside of a formula. */
export function shortQuote(text: string, most = 600): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= most) return t
  const s = t.slice(0, most - 2)
  return `${(s.split('$').length % 2 ? s.replace(/\s+\S*$/, '') : s.slice(0, s.lastIndexOf('$'))).trimEnd() || s} …`
}
export const openChat = (quote = '') => set({ open: true, quote: shortQuote(quote) })
export const closeChat = () => set({ open: false, quote: '' })
export const dropQuote = () => set({ quote: '' })
export const seen = (courseId: string) => { if (now.fresh.includes(courseId)) set({ fresh: now.fresh.filter(c => c !== courseId) }) }

export const chatsOf = async (courseId: string) => (await db.list('chat', courseId)).filter(c => !c.deleted && c.messages.length).sort((a, b) => b.at - a.at)
const append = async (id: string, courseId: string, m: ChatMessage) => { await db.update('chat', id, c => ({ ...(c ?? { id, courseId, messages: [] }), messages: [...(c?.messages ?? []), m], at: m.at })); syncSoon() }

/** Asks the tutor. Without a text it tries the last question again. */
export async function askTutor(o: { courseId: string; chatId: string; text?: string; quote?: string; spot: Spot; screen: boolean; by: By; model?: string }): Promise<void> {
  const { courseId, chatId } = o
  if (now.busy.includes(courseId)) return
  set({ busy: [...now.busy, courseId], error: null, quote: '' })
  try {
    if (o.text) await append(chatId, courseId, { id: newId(), role: 'user', text: o.text.slice(0, 4000), ...(o.quote ? { quote: o.quote } : {}), at: Date.now() })
    const course = await db.get('course', courseId), list = (await db.get('chat', chatId))?.messages ?? [], q = list[list.length - 1]
    if (!course || q?.role !== 'user') return
    const question = q.quote ? `About this part: "${q.quote}"\n\n${q.text}` : q.text, before = list.slice(0, -1).map(m => (m.quote ? { ...m, text: `About "${m.quote}": ${m.text}` } : m))
    const k = await gather(course, o.spot, question, before, o.screen), lang = answerLang(course), notes = await db.get('notes', courseId)
    let answer = '', model = '', near = false
    await orCloud(o.by, async by => { if (by === 'device') {
      const r = await askLocalHealed(`You are aka, a friendly helper for the university course "${course.title}". Answer the question of the student in ${languageName(lang)} in at most 6 short sentences.${SMALL[notes?.mode ?? 'direct']} If you are not sure, say so. Write formulas in LaTeX between $ signs. No heading.\n\n${k.brief}`, `${before.slice(-2).map(m => `${m.role === 'user' ? 'Student' : 'You'}: ${m.text.slice(0, 300)}`).join('\n')}\nStudent: ${question.slice(0, 1200)}`, 500, undefined, 0)
      answer = r.text; model = r.model; near = true
    } else {
      const r = await askHealed({ mode: 'chat', lang, title: course.title, context: k.context, question, style: notes?.mode ?? 'direct', memory: !notes?.off, labels: k.labels, ...(o.model ? { model: o.model } : {}) }, k.images)
      answer = String(r.text); model = String(r.model)
    } })
    const a = readAnswer(answer)
    if (!a.text) throw new Error('empty answer')
    await append(chatId, courseId, { id: newId(), role: 'ai', text: cleanVisuals(linked(a.text, k.links)), at: Date.now(), model, saw: near ? k.saw.slice(0, 1) : k.saw })
    void helped(courseId, o.spot).catch(() => {})
    if (!near && !notes?.off && (a.add.length || a.drop.length)) { await db.update('notes', courseId, old => (old?.off ? old : noted(old, courseId, a.add.map(text => ({ id: newId(), text })), a.drop, Date.now()))); syncSoon() }
    if (!now.open) set({ fresh: [...new Set([...now.fresh, courseId])] })
  } catch (e) { console.warn('akademiq chat', e); set({ error: { courseId, text: (e as Error).message === 'signin' ? 'Sign in to talk to aka.' : aiError(e), ...((e as Error).message === 'daily' ? { until: new Date().setUTCHours(24, 0, 0, 0) } : {}) } }) } finally { set({ busy: now.busy.filter(c => c !== courseId) }) }
}
/** Help with a problem that is not done yet is evidence for later, like a hint. */
async function helped(courseId: string, spot: Spot) {
  if (spot.kind !== 'problem') return
  const file = await db.get('file', spot.fileId), l = file ? problemsOf(file) : [], p = l.find(x => x.marker.id === spot.markerId) ?? l[0]
  if (p && (await db.get('progress', p.key))?.status !== 'done') note(courseId, p.key, 'help')
}
export async function deleteChat(c: ChatRec) { await db.update('chat', c.id, o => ({ ...(o ?? c), messages: [], deleted: true })); syncSoon() }

// Memory: the person can read and change everything in it.
const change = async (courseId: string, f: (n: { id: string; courseId: string; notes: { id: string; text: string; at: number }[]; removed: string[]; off?: boolean; mode?: Mode }) => object) => { await db.update('notes', courseId, o => { const n = o ?? { id: courseId, courseId, notes: [], removed: [] }; return { ...n, ...f(n) } }); syncSoon() }
export const forgetNote = (courseId: string, id: string) => change(courseId, n => ({ notes: n.notes.filter(x => x.id !== id), removed: [...n.removed, id].slice(-200) }))
export const addNote = (courseId: string, text: string) => db.update('notes', courseId, o => noted(o, courseId, [{ id: newId(), text: text.trim().slice(0, 220) }], [], Date.now())).then(() => syncSoon())
/** Turning it off also deletes what was remembered. */
export const remember = (courseId: string, on: boolean) => change(courseId, n => (on ? { off: false } : { off: true, notes: [], removed: [...n.removed, ...n.notes.map(x => x.id)].slice(-200) }))
