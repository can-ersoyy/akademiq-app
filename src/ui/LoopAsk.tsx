import { useEffect, useState } from 'react'
import { onStuck, type Stuck, type Way } from '../lib/local'
import { Button, Dialog, Row, Stack } from './kit'
import { Left } from './Quota'

/** Asks how to go on when the AI on this device repeats itself. Belongs once at the root of the app, because every task can end up here. */
export function LoopAsk() {
  const [ask, setAsk] = useState<(Stuck & { answer: (w: Way) => void }) | null>(null)
  useEffect(() => onStuck(s => new Promise(ok => setAsk({ ...s, answer: w => { setAsk(null); ok(w) } }))), [])
  if (!ask) return null
  return <Dialog title="The AI on this device got stuck" onClose={() => ask.answer('cancel')}>
    <Stack>
      <p>{ask.retry ? 'It started to repeat itself, so it was stopped.' : 'It repeated itself again, so it was stopped.'} How do you want to go on?</p>
      <div className="which" role="group" aria-label="How do you want to go on?">
        {ask.cloud && <Button onClick={() => ask.answer('cloud')}><b>Use cloud AI</b><span>More reliable. <Left before="Requests: " /></span></Button>}
        {ask.retry && <Button onClick={() => ask.answer('retry')}><b>Retry with local AI</b><span>Tries once more, and avoids repetitions more strongly.</span></Button>}
      </div>
      {!ask.cloud && <p className="fine">The cloud AI needs the internet and an account.</p>}
      <Row><Button variant="text" onClick={() => ask.answer('cancel')}>Cancel</Button></Row>
    </Stack>
  </Dialog>
}
