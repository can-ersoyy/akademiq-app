import { useSyncExternalStore } from 'react'
import { aiError } from './check'
import { ApiError } from './backend'
import { dayOf } from './clock'
import { problemsIn, type Known } from './daily'
import * as db from './db'
import { counted } from './exam'
import { askHealed } from './heal'
import { languageName } from './languages'
import { byOrder } from './order'
import { idOf } from './review'
import { statsOf, type Stats } from './stats'
import { answerLang } from './translate'
import type { CheckRec, StepsRec } from './types'

/*
 * A short briefing for the day, written once. AI writes it through the chat of the course, so no new kind of request
 * is needed. Without an answer a briefing is made on the device from the same numbers.
 */
export type BriefingState = 'idle' | 'running' | 'ready' | 'error'
export interface BriefingRec { day: string; headline: string; summary: string; strengths: string[]; focus: string[]; nextHref?: string; nextLabel?: string; /** 'local': made without AI. */ model: string; at: number }
export type BriefKnown = Known & { steps?: StepsRec[] }

export interface Snapshot {
  day: string
  courses: { id: string; title: string; lang: string; /** Days until the exam, 0 is today. */ examIn?: number; due: number }[]
  streak: number
  weekMinutes: number
  /** Out of 5. */
  score: number | null
  due: number
  weak: { course: string; topic: string; score: number; href: string }[]
  mistakes: { course: string; what: string }[]
  unfinished: { course: string; title: string; href: string }[]
}

const DAY = 86_400_000
const noon = (day: string) => new Date(`${day}T12:00`).getTime()
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
export const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`)

export function buildSnapshot(knowns: BriefKnown[], stats: Pick<Stats, 'streak' | 'week' | 'score'>, now = new Date()): Snapshot {
  const day = dayOf(now), courses: Snapshot['courses'] = [], weak: Snapshot['weak'] = [], mistakes: (Snapshot['mistakes'][number] & { at: number })[] = [], unfinished: (Snapshot['unfinished'][number] & { at: number })[] = []
  for (const k of knowns) {
    const c = k.course
    if (c.deleted || c.archived) continue
    const reviews = new Map(k.reviews.map(r => [r.id, r]))
    // Only cards that still exist: a review can outlive the text it came from.
    const ids = [...k.lessons.flatMap(l => l.cards.map((_, i) => idOf.card(l.id, i))), ...k.terms.map(t => idOf.term(t.id))]
    const examIn = c.exam ? Math.round((noon(c.exam) - noon(day)) / DAY) : undefined
    courses.push({ id: c.id, title: c.title, lang: answerLang(c), ...(examIn !== undefined && examIn >= 0 ? { examIn } : {}), due: ids.filter(id => (reviews.get(id)?.due ?? '9') <= day).length })

    const newest = new Map<string, CheckRec>()
    for (const x of counted(k.checks, k.attempts)) if ((newest.get(x.problemId)?.at ?? 0) < x.at) newest.set(x.problemId, x)
    const keys = new Set(problemsIn(k.files).map(p => p.key))
    for (const t of k.plan?.topics ?? []) {
      const own = [...new Set([...t.problems.filter(p => keys.has(p)), ...problemsIn(k.files.filter(f => f.topicId === t.id)).map(p => p.key)])]
      const scores = own.flatMap(p => newest.get(p)?.score ?? []), score = scores.reduce((a, b) => a + b, 0) / scores.length
      if (scores.length && score <= 3) weak.push({ course: c.title, topic: t.title, score: Math.round(score * 10) / 10, href: `#/c/${c.id}/t/${t.id}` })
    }
    for (const x of newest.values()) if (x.score <= 3) for (const w of x.wrong ?? []) mistakes.push({ course: c.title, what: w.what.slice(0, 200), at: x.at })
    for (const s of k.steps ?? []) if (s.place && !s.place.done && s.place.i > 0) unfinished.push({ course: c.title, title: s.title, href: `#/c/${c.id}/t/${s.topicId}`, at: s.place.at })
  }
  const bare = <T extends { at: number }>(list: T[], n: number) => list.sort((a, b) => b.at - a.at).slice(0, n).map(({ at: _, ...x }) => x)
  return {
    day, courses, streak: stats.streak, weekMinutes: Math.round(stats.week / 60), score: stats.score === null ? null : Math.round(stats.score * 10) / 10,
    due: courses.reduce((n, c) => n + c.due, 0), weak: weak.sort((a, b) => a.score - b.score).slice(0, 5), mistakes: bare(mistakes, 6), unfinished: bare(unfinished, 4),
  }
}

/** The briefing without AI. The same numbers always give the same words. */
export function localBriefing(s: Snapshot, now = new Date()): BriefingRec {
  const exam = s.courses.filter(c => c.examIn !== undefined).sort((a, b) => a.examIn! - b.examIn!)[0], near = exam && exam.examIn! <= 21 ? exam : undefined
  const weak = s.weak[0], open = s.unfinished[0], dueCourse = [...s.courses].sort((a, b) => b.due - a.due)[0]
  const headline = near ? `${near.title}: exam ${inDays(near.examIn!)}` : s.due ? `${plural(s.due, 'card')} to repeat today` : weak ? `Strengthen ${weak.topic}` : open ? `Finish ${open.title}` : 'A calm day to move forward'
  const summary = [
    s.weekMinutes ? `You studied ${s.weekMinutes} minutes in the last 7 days.` : 'A short session today is a good way to start.',
    weak ? `Your checks lost the most points in ${weak.topic} (${weak.course}).` : open ? `A lesson in ${open.course} is waiting where you left it.` : '',
  ].filter(Boolean).join(' ')
  const strengths = [
    s.streak >= 2 ? `${s.streak} days in a row` : '',
    s.score !== null && s.score >= 3.5 ? `Checks average ${s.score} of 5` : '',
    s.weekMinutes >= 60 ? 'Regular study time this week' : '',
  ].filter(Boolean)
  const focus = [
    near ? `Prepare for the ${near.title} exam` : '',
    ...s.weak.slice(0, 2).map(w => `Practise ${w.topic}`),
    s.due ? `Repeat ${plural(s.due, 'due card')}` : '',
    open ? `Continue the lesson ${open.title}` : '',
  ].filter(Boolean).slice(0, 4)
  const next = open ? { nextHref: open.href, nextLabel: `Continue ${open.title}` } : weak ? { nextHref: weak.href, nextLabel: `Practise ${weak.topic}` }
    : (near ?? (dueCourse?.due ? dueCourse : s.courses[0])) ? { nextHref: `#/c/${(near ?? (dueCourse?.due ? dueCourse : s.courses[0])).id}`, nextLabel: `Open ${(near ?? (dueCourse?.due ? dueCourse : s.courses[0])).title}` } : {}
  return { day: s.day, headline, summary, strengths, focus, ...next, model: 'local', at: now.getTime() }
}

const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '')
const items = (v: unknown) => (Array.isArray(v) ? v.map(x => clean(x, 140)).filter(Boolean).slice(0, 4) : [])

/** Reads the answer of the AI. Free text instead of JSON still makes a briefing; links always come from the device. */
export function readBriefing(text: string, base: BriefingRec, model: string): BriefingRec {
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a >= 0 && b > a) {
    try {
      const o = JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>
      const headline = clean(o.headline, 100), summary = clean(o.summary, 600), strengths = items(o.strengths), focus = items(o.focus)
      if (headline || summary) return { ...base, headline: headline || base.headline, summary: summary || base.summary, strengths: strengths.length ? strengths : base.strengths, focus: focus.length ? focus : base.focus, model }
    } catch { /* read as text */ }
  }
  const lines = text.replace(/```\w*/g, '').split('\n').map(l => clean(l, 600)).filter(Boolean)
  // Broken JSON is not worth showing.
  if (!lines.length || lines[0].startsWith('{')) throw new Error('empty answer')
  return { ...base, headline: lines.length > 1 ? lines[0].slice(0, 100) : base.headline, summary: (lines.length > 1 ? lines.slice(1) : lines).join(' ').slice(0, 600), model }
}

// What is kept on the device ----------------------------------------------------

const memory = new Map<string, string>()
const read = (key: string) => { try { return localStorage.getItem(key) ?? memory.get(key) ?? null } catch { return memory.get(key) ?? null } }
const write = (key: string, value: string) => { memory.set(key, value); try { localStorage.setItem(key, value) } catch { /* private mode */ } }
const recKey = (day: string) => `${db.account()}:briefing:${day}`
const dismissKey = (day: string) => `${db.account()}:briefing-dismissed:${day}`
const today = () => dayOf(Date.now())

export function getTodayBriefing(day = today()): BriefingRec | null {
  try { const r = JSON.parse(read(recKey(day)) ?? 'null') as BriefingRec | null; return r?.day === day && Array.isArray(r.strengths) && Array.isArray(r.focus) ? r : null } catch { return null }
}
export const isBriefingDismissed = (day = today()) => read(dismissKey(day)) === '1'
export function dismissBriefing(day = today()) { write(dismissKey(day), '1'); tell() }

// The work in the background -----------------------------------------------------

interface Job { key: string; state: BriefingState; error: string; /** Finished just now and not seen yet. */ fresh: boolean; done?: Promise<BriefingRec> }
let job: Job = { key: '', state: 'idle', error: '', fresh: false }
let version = 0
const subs = new Set<() => void>()
function tell() { version++; subs.forEach(f => f()) }

export function clearBriefingError() { if (job.state === 'error') { job = { ...job, state: 'ready', error: '' }; tell() } }
export function seenBriefing() { if (job.fresh) { job = { ...job, fresh: false }; tell() } }

/** Everything that the briefing and the Today page are made from. */
export async function loadBriefingData() {
  const [all, files, progress, checks, times, plans, attempts] = await Promise.all([db.list('course'), db.list('file'), db.list('progress'), db.list('check'), db.list('time'), db.list('plan'), db.list('attempt')])
  const stats = statsOf({ courses: all, files, progress, checks, times, plans, attempts }, null)
  const knowns: BriefKnown[] = await Promise.all(all.filter(c => !c.deleted && !c.archived).sort(byOrder).map(async course => {
    const id = course.id, [plan, files, progress, checks, attempts, lessons, reviews, terms, logs, hints, last, steps] = await Promise.all([db.get('plan', id), db.list('file', id), db.list('progress', id), db.list('check', id), db.list('attempt', id), db.list('lesson', id), db.list('review', id), db.list('term', id), db.list('log', id), db.list('hint', id), db.get('daily', id), db.list('steps', id)])
    return { course, plan, files, progress, checks, attempts, lessons, reviews, terms, logs, hints, last, steps }
  }))
  return { knowns, stats }
}

const QUESTION = (language: string) => `Write my study briefing for today from the numbers in the material. It is about all my courses, not only this one.
Answer with exactly one JSON object and nothing else:
{"headline": "at most 8 words", "summary": "2 or 3 short sentences: where I stand and what matters most today", "strengths": ["up to 3 short points"], "focus": ["up to 3 concrete things to do today, most important first"]}
Use only facts from the material. Invent nothing. Calm and matter of fact, no praise, no exclamation marks, no formulas, no Markdown.
Write the values in ${language}.`

const material = ({ courses, weak, unfinished, ...s }: Snapshot) => JSON.stringify({
  ...s, courses: courses.map(({ title, examIn, due }) => ({ title, examInDays: examIn, dueCards: due })),
  weakTopics: weak.map(({ href: _, ...w }) => w), unfinishedLessons: unfinished.map(({ href: _, ...u }) => u),
})

function notify(r: BriefingRec) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const n = new Notification('Your study briefing is ready', { body: r.headline, tag: 'akademiq-briefing' })
    n.onclick = () => { window.focus(); location.hash = '#/daily'; n.close() }
  } catch { /* some browsers only allow this from a service worker */ }
}

/**
 * Prepares the briefing of today. It goes on when the page is left. Once the AI has written one, that one stays for the
 * day; one made on the device can be tried again.
 */
export function startBriefing(knowns: BriefKnown[], stats: Pick<Stats, 'streak' | 'week' | 'score'>, model?: string): Promise<BriefingRec> {
  const now = new Date(), day = dayOf(now), key = recKey(day), account = db.account(), had = getTodayBriefing(day)
  if (job.key === key && job.state === 'running') return job.done!
  if (had && had.model !== 'local') return Promise.resolve(had)
  const snapshot = buildSnapshot(knowns, stats, now), local = localBriefing(snapshot, now), first = snapshot.courses[0]
  job = { key, state: 'running', error: '', fresh: false }
  const work = async () => {
    let rec = local, error = ''
    if (first) {
      try {
        const r = await askHealed({ mode: 'chat', lang: first.lang, title: 'Study briefing', context: material(snapshot), question: QUESTION(languageName(first.lang)), style: 'direct', memory: false, labels: [], ...(model ? { model } : {}) }, []) as { text?: string; model?: string }
        rec = readBriefing(String(r.text ?? ''), local, String(r.model || 'ai'))
      } catch (e) {
        // Signed out or offline is no fault: the briefing from the device is simply it.
        const quiet = (e instanceof ApiError && e.message === 'signin') || (typeof navigator !== 'undefined' && navigator.onLine === false)
        if (!quiet) { console.warn('akademiq briefing', e); error = aiError(e) }
      }
    }
    write(key, JSON.stringify(rec))
    const here = db.account() === account
    job = { key, state: error ? 'error' : 'ready', error, fresh: here }
    tell()
    if (here) notify(rec)
    return rec
  }
  job.done = work()
  tell()
  return job.done
}

// For the pages ------------------------------------------------------------------

function subscribe(f: () => void) {
  subs.add(f)
  // Other windows, and the turn of the day while the app stays open.
  const other = () => tell(), t = setInterval(f, 60_000)
  if (typeof window !== 'undefined') { window.addEventListener('storage', other); document.addEventListener('visibilitychange', f) }
  return () => { subs.delete(f); clearInterval(t); if (typeof window !== 'undefined') { window.removeEventListener('storage', other); document.removeEventListener('visibilitychange', f) } }
}
const snap = () => `${version}|${db.account()}|${today()}`

export function useBriefing() {
  useSyncExternalStore(subscribe, snap)
  const day = today(), rec = getTodayBriefing(day), mine = job.key === recKey(day)
  const state: BriefingState = mine ? job.state : rec ? 'ready' : 'idle'
  return { day, rec, state, error: mine ? job.error : '', fresh: mine && job.fresh, dismissed: isBriefingDismissed(day) }
}
