import { useEffect, useState } from 'react'
import { dismissBriefing, loadBriefingData, seenBriefing, startBriefing, useBriefing } from '../lib/briefing'
import * as db from '../lib/db'
import { useLive, useRoute } from './hooks'
import { Button, IconButton } from './kit'
import './daily.css'

/** Reads what there is to know and starts the briefing. `busy` covers the moment of reading. */
export function usePrepare() {
  const [busy, setBusy] = useState(false)
  const prepare = () => { setBusy(true); void loadBriefingData().then(({ knowns, stats }) => { void startBriefing(knowns, stats) }).catch(e => console.warn('akademiq briefing', e)).finally(() => setBusy(false)) }
  return { busy, prepare }
}

export const Preparing = () => <p className="brief-running" role="status"><i aria-hidden />Preparing your briefing. You can go on with other things.</p>

/** Asks once a day whether a briefing should be made. */
export function BriefingPrompt() {
  const { rec, state, dismissed } = useBriefing(), { busy, prepare } = usePrepare()
  const courses = useLive(async () => (await db.list('course')).filter(c => !c.deleted && !c.archived).length, ['course'], [])
  if (!courses || rec || dismissed) return null
  return <section className="brief-prompt" aria-label="Study briefing">
    {state === 'running' || busy ? <Preparing /> : <>
      <div><h2>Prepare today's study briefing?</h2><p className="fine">A short look at where you stand and what to do first.</p></div>
      <div className="brief-actions"><Button variant="primary" onClick={prepare}>Prepare in background</Button><Button variant="text" onClick={() => dismissBriefing()}>Not today</Button></div>
    </>}
  </section>
}

/** Says that a briefing is ready, wherever the person is by then. */
export function BriefingToast() {
  const { rec, fresh } = useBriefing(), route = useRoute(), there = route === '/daily'
  useEffect(() => { if (there && fresh) seenBriefing() }, [there, fresh])
  if (!fresh || !rec || there) return null
  return <div className="brief-toast" role="status">
    <a href="#/daily" onClick={seenBriefing}><b>Your briefing is ready</b><span>{rec.headline}</span></a>
    <IconButton label="Close" icon="close" size={18} onClick={seenBriefing} />
  </div>
}
