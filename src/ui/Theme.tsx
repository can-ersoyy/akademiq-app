import { DESIGNS, setLook, THEMES, useLook, type Design, type Theme } from '../lib/theme'
import { Button, Check, Icon, Popover, Stack } from './kit'

const ABOUT: Record<Design, string> = { classic: 'Ruled paper and blue ink', studio: 'Calm blocks of colour, round controls, a book face for reading', folio: 'A textbook with a yellow spine: contents at the side, and a margin beside the text' }
/** Choice of the look. It changes at once, so there is nothing to save. */
export function Looks() {
  const l = useLook()
  return <Stack><div className="designs" role="radiogroup" aria-label="Design">{(Object.keys(DESIGNS) as Design[]).map(d => <Button key={d} type="button" role="radio" aria-checked={l.design === d} onClick={() => setLook({ design: d })}><span className="design" data-design={d} aria-hidden><i /><i /><i /></span><b>{DESIGNS[d]}</b><span className="fine">{ABOUT[d]}</span></Button>)}</div>
    <div className="looks" role="radiogroup" aria-label="Colours">{(Object.keys(THEMES) as Theme[]).map(t => <Button key={t} role="radio" aria-checked={l.theme === t} onClick={() => setLook({ theme: t })}><span className="look" data-look={t} aria-hidden>Aa</span>{THEMES[t]}</Button>)}</div>
    <Check checked={!!l.easier} onChange={e => setLook({ easier: e.target.checked })}><span>Easier reading<span className="fine block">Bigger text, more space between the lines, a narrower column. Good on phones.</span></span></Check>
    {l.theme !== 'light' && <Check checked={l.pages} onChange={e => setLook({ pages: e.target.checked })}><span>Also for PDF pages, paper and figures<span className="fine block">Only how they are shown. Your handwriting keeps its colours. Turn it off if writing feels slow.</span></span></Check>}</Stack>
}
/** In the bar of every page. */
export function ThemeButton() {
  return <Popover title="Look" trigger={<button className="icon" aria-label="Look: light, dark, sepia or grayscale" title="Look"><Icon name="moon" /></button>}><Looks /></Popover>
}
