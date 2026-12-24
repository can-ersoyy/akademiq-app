import { useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { AI_ERRORS } from '../lib/check'
import * as db from '../lib/db'
import { isLang, LANGUAGES, languageName, type Lang } from '../lib/languages'
import { localState, MODELS, onLocal, type By } from '../lib/local'
import { dropLanguage, languagesOf, showLanguage, type LanguageState } from '../lib/translate'
import type { CourseRec } from '../lib/types'
import { onWriter, pauseTranslating, startTranslating, writerState } from '../lib/writer'
import { useLive } from './hooks'
import { Left } from './Quota'
import { Button, Check, Dialog, Icon, Meter, Radio, Row, Stack } from './kit'

const codes = Object.keys(LANGUAGES) as Lang[]
/** Names the language that is shown, and opens the choice. */
export function LanguageButton({ course, small }: { course: CourseRec; small?: boolean }) {
  const [open, setOpen] = useState(false), name = languageName(isLang(course.show) ? course.show : course.lang)
  return <><button className={small ? 'icon' : 'language'} aria-label={`Language: ${name}. Change`} title={`Language: ${name}`} onClick={() => setOpen(true)}><Icon name="globe" size={small ? 20 : 18} />{!small && name}</button>{open && <LanguageSheet course={course} onClose={() => setOpen(false)} />}</>
}
export function LanguageSheet({ course, onClose }: { course: CourseRec; onClose: () => void }) {
  const w = useSyncExternalStore(onWriter, writerState), here = useSyncExternalStore(onLocal, localState)
  // The course is read again here, because the page behind may hold an older one.
  const s = useLive(async () => { const c = (await db.get('course', course.id)) ?? course; return { course: c, ...(await languagesOf(c)) } }, ['course', 'plan', 'lesson', 'typeset', 'file', 'translation'], [course.id, w])
  const [add, setAdd] = useState<Lang | ''>(''), [by, setBy] = useState<By>('cloud'), [sure, setSure] = useState<Lang | ''>('')
  if (!s) return null
  const show = isLang(s.course.show) ? s.course.show : '', mine = w.courseId === course.id, who: By = here.size ? by : 'cloud'
  const row = (l: LanguageState) => {
    const full = l.done >= l.total, note = l.by ? (mine && w.until ? `${w.note}. Continues at ${new Date(w.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : `Translating: ${l.done} of ${l.total} texts`) : full ? 'Complete' : `${l.done} of ${l.total} texts. The rest is shown in the original.`
    return <li key={l.lang}><Radio name="language" checked={show === l.lang} onChange={() => void showLanguage(course.id, l.lang)}><span><b>{LANGUAGES[l.lang]}</b><span className="fine">{note}</span></span></Radio>
      {!full && <Meter percent={(100 * l.done) / Math.max(1, l.total)} role="img" aria-label={`${l.done} of ${l.total} texts`} />}
      <Row>{l.by ? <Button onClick={() => void pauseTranslating(course.id, l.lang)}>Pause</Button> : !full && backend.signedIn() && <Button onClick={() => void startTranslating(course.id, l.lang, who)}>Translate the rest{who === 'cloud' ? ` (about ${l.requests} ${l.requests === 1 ? 'request' : 'requests'})` : ' on this device'}</Button>}
        {sure === l.lang ? <Button variant="danger" onClick={() => { setSure(''); void dropLanguage(course.id, l.lang) }}>Really remove {LANGUAGES[l.lang]}?</Button> : <Button variant="text" onClick={() => setSure(l.lang)}>Remove</Button>}</Row></li>
  }
  const error = !s.list.some(l => l.by) && (w.note === 'nomodel' ? 'The AI on this device is turned off. Turn one on in the settings, or use the cloud.' : AI_ERRORS[w.note])
  return <Dialog title="Language of this course" onClose={onClose}>
    <ul className="languages"><li><Radio name="language" checked={!show} onChange={() => void showLanguage(course.id, '')}><span><b>Original</b><span className="fine">{languageName(s.course.lang)}</span></span></Radio></li>{s.list.map(row)}</ul>
    {error && <p className="bad" role="alert">{error}</p>}
    {!backend.signedIn() ? <p>Sign in to translate this course.</p> : s.total > 0 && <Stack as="form" className="add-language" onSubmit={e => { e.preventDefault(); if (add) { void startTranslating(course.id, add, who); setAdd('') } }}>
      <label>Add a language<select required value={add} onChange={e => setAdd(e.target.value as Lang)}><option value="">Choose</option>{codes.filter(c => !s.list.some(l => l.lang === c)).map(c => <option key={c} value={c}>{LANGUAGES[c]}{c === s.course.lang ? ' (for parts in other languages)' : ''}</option>)}</select></label>
      {here.size && <fieldset className="choice"><legend>Who translates?</legend><Radio name="who" checked={by === 'cloud'} onChange={() => setBy('cloud')}><span><b>Cloud</b>, more reliable.</span></Radio><Radio name="who" checked={by === 'device'} onChange={() => setBy('device')}><span><b>This device ({MODELS[here.size].name})</b>, an experiment. It can get the meaning wrong, so do not rely on it for exams.</span></Radio></fieldset>}
      <Button variant="primary" disabled={!add}>Translate</Button>
      <p className="fine">{who === 'cloud' ? <>Needs about {s.fresh} AI {s.fresh === 1 ? 'request' : 'requests'}<Left kind="writes" before=", " />. </> : 'Uses none of your AI requests. '}It goes on while akademiq is open. Formulas stay exactly as they are. Original PDF pages and pictures cannot be translated.</p></Stack>}
    <p className="fine">Hints, checks and explanations are written in the language you read.</p>
    {show && <Check checked={!!s.course.side} onChange={e => { void db.put('course', { ...s.course, side: e.target.checked || undefined }) }}><span>Both languages next to each other, paragraph by paragraph</span></Check>}
  </Dialog>
}
