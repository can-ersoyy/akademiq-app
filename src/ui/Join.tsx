import { useState } from 'react'
import { importShare } from '../lib/share'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { go } from './hooks'

/** A course that someone shared by link. Nothing is shown before it is taken in. */
export function Join({ courseId, onAccount }: { courseId: string; onAccount: () => void }) {
  const [state, setState] = useState<'ask' | 'busy' | 'error'>('ask'), [note, setNote] = useState('')
  const take = async () => {
    setState('busy'); setNote('')
    try { const id = await importShare(courseId); go(`/c/${id}`) } catch (e) { setState('error'); setNote((e as Error).message === 'signin' ? '' : 'This link does not work any more, or the course was taken back.') }
  }
  return <main className="home">
    <header className="bar"><HomeButton /></header>
    <div className="home-in narrow">
      <h1>A shared course</h1>
      {state === 'busy' ? <p role="status">Getting the course …</p> : <>
        <p>Someone shared a course with you. It comes with its texts and files, without their handwriting and results: you begin at the start and write your own.</p>
        <div className="row">{state === 'ask' ? <button className="main" onClick={() => void take()}>Add the course</button> : <button className="main" onClick={() => void take()}>Try again</button>}<button onClick={onAccount}>Sign in</button></div>
        {note && <p className="bad" role="alert">{note}</p>}
      </>}
      <p className="fine"><Icon name="file" size={14} /> The link works only with the key in it, and only while the sender keeps it.</p>
    </div>
  </main>
}
