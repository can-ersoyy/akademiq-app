import { useMemo, useState, type ReactNode } from 'react'
import { callouts, evaluate, poles, push, readFormula, short, spread, startValues, toTex, weakest, widen, yRange, type Env, type Lab, type LabVar, type Preset } from '../lib/formulaLab'
import type { Plot } from '../lib/visuals'
import { Icon, Playable, Rich, Sheet } from './bits'
import { PlotView, Swatch, useWidth } from './Visual'
import './formulalab.css'

/** Formulas in here get a button that opens them in the playground. `all`: also the ones inside a line. */
export function FormulaPlay({ all, children }: { all?: boolean; children: ReactNode }) {
  const [tex, setTex] = useState<string | null>(null), lab = tex === null ? null : readFormula(tex)
  const open = (e: React.MouseEvent) => {
    const button = (e.target as Element).closest?.('[data-explore]'); if (!button) return
    e.stopPropagation()
    // An explained term may have wrapped the formula in the meantime.
    const before = button.previousElementSibling as HTMLElement | null
    setTex((before?.matches('[data-tex]') ? before : before?.querySelector<HTMLElement>('[data-tex]:last-of-type'))?.dataset.tex ?? null)
  }
  return <><div className="playable" onClick={open}><Playable value={all ? 'all' : 'display'}>{children}</Playable></div>
    {lab && <Sheet title="Break the formula" wide onClose={() => setTex(null)}><FormulaLab key={tex} lab={lab} /></Sheet>}</>
}

type Ranges = Record<string, { min: number; max: number }>
const PRESETS: [Preset, string][] = [['zero', 'Zero out'], ['extreme', 'Extreme'], ['flip', 'Flip sign']]
const TONES = { bad: 'alert', warn: 'alert', info: 'bulb' }

function FormulaLab({ lab }: { lab: Lab }) {
  const begin = useMemo(() => startValues(lab), [lab]), room = useMemo((): Ranges => Object.fromEntries(lab.vars.map(v => [v.id, { min: v.min, max: v.max }])), [lab])
  const [env, setEnv] = useState(begin), [ranges, setRanges] = useState(room), [axis, setAxis] = useState(lab.axis), [target, setTarget] = useState(() => weakest(lab, begin))
  const { min, max } = ranges[axis], name = `$${lab.name}$`, text = new Map(lab.vars.map(v => [v.id, v.text]))
  const set = (next: Env) => { setEnv(e => ({ ...e, ...next })); setRanges(r => ({ ...r, ...Object.fromEntries(Object.entries(next).map(([id, v]) => [id, widen(r[id], v)])) })) }
  const zoom = (by: number) => setRanges(r => ({ ...r, [axis]: { min: min * by, max: max * by } }))
  const changed = axis !== lab.axis || lab.vars.some(v => env[v.id] !== begin[v.id] || ranges[v.id].min !== room[v.id].min || ranges[v.id].max !== room[v.id].max)
  // Moving along the axis moves the point, not the curve.
  const moved = lab.vars.some(v => v.id !== axis && env[v.id] !== begin[v.id])
  const value = evaluate(lab, env), other = lab.two ? evaluate(lab, env, true) : value
  const plot = useMemo((): Plot => {
    const curve = (e: Env, name: string, dash: boolean, minus = false) => ({ raw: '', name, dash, f: (x: number) => { const y = evaluate(lab, { ...e, [axis]: x }, minus); return Math.abs(y) < 1e12 ? y : NaN } })
    const curves = [curve(env, lab.two ? 'Now, with +' : 'Now', false), ...(lab.two ? [curve(env, 'Now, with −', false, true)] : []), ...(moved ? [curve(begin, lab.two ? 'At the start, with +' : 'At the start', true)] : [])]
    const xs = spread(min, max, 320), ys = curves.map(c => yRange(xs.map(c.f))), here = [value, other].filter(y => Number.isFinite(y) && Math.abs(y) < 1e12)
    const y: [number, number] = [Math.min(...ys.map(r => r[0])), Math.max(...ys.map(r => r[1]))]
    const walls = poles(lab, env, axis, min, max), points = [...new Set(here)].filter(() => env[axis] >= min && env[axis] <= max).map(y => ({ x: env[axis], y, name: '' }))
    return { title: `The formula over ${text.get(axis)}.`, x: [min, max], y, grid: true, xlabel: text.get(axis)!, ylabel: '', curves, points, lines: walls.length > 12 ? [] : walls.map(p => ({ x: p.x, name: '' })) } as Plot
    // eslint-disable-next-line
  }, [lab, env, axis, min, max, begin, moved, value, other])
  const said = useMemo(() => callouts(lab, env, axis, min, max), [lab, env, axis, min, max])
  const [ref, w] = useWidth()
  const reset = () => { setEnv(begin); setRanges(room); setAxis(lab.axis); setTarget(weakest(lab, begin)) }
  const pushed = (how: Preset) => set(Object.fromEntries(lab.vars.filter(v => (target ? v.id === target : v.id !== axis)).map(v => [v.id, push(env[v.id], how)])))

  return <div className="flab">
    <div className="flab-formula"><Rich text={`$$${lab.tex}$$`} /></div>
    <div className="flab-in">
      <div className="flab-view visual">
        <div ref={ref}>{w > 0 && <PlotView p={plot} w={w} base={plot.y!} hidden={[]} />}</div>
        <div className="flab-under">
          <span className="flab-legend">{plot.curves.length > 1 && plot.curves.map((c, i) => <span key={c.name}><Swatch i={i} dash={c.dash} />{c.name}</span>)}</span>
          <button type="button" className="icon" aria-label="Zoom in" title="Zoom in" disabled={max < 0.01} onClick={() => zoom(0.5)}>+</button><button type="button" className="icon" aria-label="Zoom out" title="Zoom out" disabled={max >= 1e6} onClick={() => zoom(2)}>−</button>
        </div>
        <div className="flab-value"><Rich inline text={name} /><output> = <b>{short(value)}</b>{lab.two && <> or <b>{short(other)}</b></>}</output></div>
        <div className="flab-numbers"><Rich text={`$\\displaystyle ${toTex(lab.expr, env)}$`} /></div>
      </div>
      <div className="flab-side">
        {lab.vars.length > 1 && <label className="flab-pick">Horizontal axis<select aria-label="Horizontal axis" value={axis} onChange={e => setAxis(e.target.value)}>{lab.vars.map(v => <option key={v.id} value={v.id}>{v.text}</option>)}</select></label>}
        {lab.vars.map(v => <Knob key={v.id} v={v} value={env[v.id]} range={ranges[v.id]} axis={v.id === axis} onChange={n => { set({ [v.id]: n }); setTarget(t => (t ? v.id : t)) }} />)}
        <div className="flab-break">
          <label className="flab-pick">Break<select aria-label="Break" value={target} onChange={e => setTarget(e.target.value)}>{lab.vars.map(v => <option key={v.id} value={v.id}>{v.text}</option>)}{lab.vars.length > 2 && <option value="">all but the axis</option>}</select></label>
          <div className="row">{PRESETS.map(([how, label]) => <button key={how} type="button" onClick={() => pushed(how)}>{label}</button>)}<button type="button" disabled={!changed} onClick={reset}>Reset</button></div>
        </div>
      </div>
    </div>
    <ul className="flab-said" aria-live="polite">{said.length ? said.map(c => <li key={c.title + c.text} className={c.tone}><Icon name={TONES[c.tone]} size={18} /><div><b>{c.title}</b> <Rich inline text={c.text} /></div></li>) : <li className="calm"><Icon name="check" size={18} /><div>Nothing is broken yet. Push a value to its limit.</div></li>}</ul>
    {lab.notes.map(n => <p key={n} className="fine"><Rich inline text={n} /></p>)}
  </div>
}

/** One value: a slider for the feeling, and a field for any number at all. */
function Knob({ v, value, range, axis, onChange }: { v: LabVar; value: number; range: { min: number; max: number }; axis: boolean; onChange: (n: number) => void }) {
  // While someone types, "-" and "1e" are not numbers yet.
  const [draft, setDraft] = useState<string | null>(null), step = v.whole && range.max <= 200 ? 1 : (range.max - range.min) / 200
  return <div className="flab-knob"><span className="flab-name"><Rich inline text={`$${v.id}$`} />{axis && <small> on the axis</small>}</span>
    <input type="text" inputMode="text" autoComplete="off" aria-label={`Value of ${v.text}`} value={draft ?? String(Number(value.toPrecision(6)))} onChange={e => { setDraft(e.target.value); const s = e.target.value.replace(',', '.').replace('−', '-').trim(), n = Number(s); if (s && Number.isFinite(n) && Math.abs(n) <= 1e9) onChange(n) }} onBlur={() => setDraft(null)} />
    <input type="range" min={range.min} max={range.max} step={step} value={value} aria-label={`Slider ${v.text}`} aria-valuetext={short(value)} onChange={e => { setDraft(null); onChange(Number(Number(e.target.value).toPrecision(12))) }} /></div>
}
