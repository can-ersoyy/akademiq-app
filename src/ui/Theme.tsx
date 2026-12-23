import { useState } from 'react'
import { setLook, THEMES, useLook, type Theme } from '../lib/theme'
import { Icon, Sheet } from './bits'

/** Choice of the look. It changes at once, so there is nothing to save. */
export function Looks() {
  const l = useLook()
  return <div className="stack"><div className="looks" role="radiogroup" aria-label="Look">{(Object.keys(THEMES) as Theme[]).map(t => <button key={t} role="radio" aria-checked={l.theme === t} onClick={() => setLook({ theme: t })}><span className="look" data-look={t} aria-hidden>Aa</span>{THEMES[t]}</button>)}</div>
    <label className="tick"><input type="checkbox" checked={!!l.easier} onChange={e => setLook({ easier: e.target.checked })} /><span>Easier reading<span className="fine block">Bigger text, more space between the lines, a narrower column. Good on phones.</span></span></label>
    {l.theme !== 'light' && <label className="tick"><input type="checkbox" checked={l.pages} onChange={e => setLook({ pages: e.target.checked })} /><span>Also for PDF pages, paper and figures<span className="fine block">Only how they are shown. Your handwriting keeps its colours. Turn it off if writing feels slow.</span></span></label>}</div>
}
/** In the bar of every page. */
export function ThemeButton() {
  const [open, setOpen] = useState(false)
  return <><button className="icon" aria-label="Look: light, dark, sepia or grayscale" title="Look" onClick={() => setOpen(true)}><Icon name="moon" /></button>{open && <Sheet title="Look" onClose={() => setOpen(false)}><Looks /></Sheet>}</>
}
