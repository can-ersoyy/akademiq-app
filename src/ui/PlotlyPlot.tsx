import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { figure, type Paint } from '../lib/plotfigure'
import type { Plot } from '../lib/visuals'
import { Button } from './kit'

type Lib = typeof import('plotly.js-dist-min')
let lib: Promise<Lib> | undefined
/** Plotly is large, so it is loaded only when the first plot comes into view. After a failure, the next try starts anew. */
const load = () => (lib ??= import('plotly.js-dist-min').then(m => (m as unknown as { default?: Lib }).default ?? m, e => { lib = undefined; throw e }))

const root = document.documentElement
// Tells of every change of the theme, also when the device goes from day to night.
const onTheme = (f: () => void) => { const o = new MutationObserver(f); o.observe(root, { attributes: true, attributeFilter: ['data-theme'] }); return () => o.disconnect() }
function paint(): Paint {
  const css = getComputedStyle(root), v = (n: string) => css.getPropertyValue(`--${n}`).trim()
  return { ink: v('ink'), soft: v('soft'), faint: v('faint'), grid: v('grid'), paper: v('paper'), font: css.fontFamily, hues: ['h0', 'h1', 'h2', 'h3'].map(v), gray: root.dataset.theme === 'gray' }
}
let gl: boolean | undefined
const hasGl = () => { if (gl === undefined) try { const c = document.createElement('canvas').getContext('webgl'); gl = !!c; c?.getExtension('WEBGL_lose_context')?.loseContext() } catch { gl = false } return gl }

const SAVE = { width: 1000, height: 640 }
/** The buttons of a plot. */
function settings(P: Lib, title: string, layout: Record<string, unknown>): object {
  const save = { name: 'save', title: 'Save as a picture', icon: P.Icons.camera, click: (g: unknown) => {
    // As it is seen now, with the title and the names that stand outside of the drawing.
    const now = g as { data: { showlegend?: boolean }[]; layout: Record<string, unknown> & { margin?: object } }
    const full = { ...now.layout, ...SAVE, paper_bgcolor: paint().paper, title: { text: title.replace(/&/g, '&amp;').replace(/</g, '&lt;'), font: { size: 18 } }, showlegend: now.data.filter(t => t.showlegend).length > 1, legend: { orientation: 'h', y: -0.15 }, margin: { ...now.layout.margin, t: 64, r: 40, b: 80 } }
    void P.downloadImage({ data: now.data, layout: full } as never, { ...SAVE, format: 'png', scale: 2, filename: title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'plot' } as never)
  } }
  const rows = layout.scene ? [['zoom3d', 'pan3d', 'tableRotation', 'resetCameraDefault3d'], [save]] : layout.polar ? [[save]] : [['zoom2d', 'pan2d'], ['zoomIn2d', 'zoomOut2d', 'resetScale2d'], [save]]
  return { displaylogo: false, displayModeBar: true, scrollZoom: false, modeBarButtons: rows }
}
/** A plot that can be zoomed, turned and saved as a picture. Until Plotly is there, or if it cannot be loaded, `children` are shown. */
export function PlotlyPlot({ p, first, w, hidden, children }: { p: Plot; first: Plot; w: number; hidden: number[]; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), div = useRef<HTMLDivElement>(null), config = useRef<object>(null), [near, setNear] = useState(false), [state, setState] = useState<'wait' | 'ready' | 'failed'>('wait'), [again, setAgain] = useState(0)
  const theme = useSyncExternalStore(onTheme, () => root.dataset.theme)
  const deep = p.surface?.mode === 'surface', h = Math.round(p.surface || p.polar || p.parametric ? Math.min(440, Math.max(300, w * 0.72)) : Math.min(340, Math.max(210, w * 0.58)) + 24)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fig = useMemo(() => (near ? figure(p, first, paint(), { w, h, hidden, touch: matchMedia('(pointer: coarse)').matches, gl: !deep || hasGl() }) : null), [near, p, first, w, h, hidden, theme, deep])

  // A browser has room for few 3D drawings, so one far away gives its place back.
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => { if (e.isIntersecting || deep) setNear(e.isIntersecting) }, { rootMargin: '600px 0px' })
    o.observe(box.current!)
    return () => o.disconnect()
  }, [deep])
  useEffect(() => {
    if (!near) return
    const el = div.current!
    return () => { setState('wait'); void lib?.then(P => P.purge(el), () => {}) }
  }, [near])
  useEffect(() => {
    if (!fig) return
    let live = true
    const draw = async () => {
      const P = await load(), el = div.current
      if (!live || !el) return
      // Always the same settings: with other ones, Plotly would begin anew and forget the zoom.
      config.current ??= settings(P, p.title, fig.layout)
      await P.react(el, fig.data as never, fig.layout as never, config.current as never)
      if (live) setState('ready')
    }
    draw().catch(() => { if (live) setState(s => (s === 'ready' ? s : 'failed')) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fig, again])

  const ready = state === 'ready'
  return <div ref={box} className="plotly-box" role="group" aria-label={`Plot. ${p.title}`} style={{ height: ready || !children ? h : undefined }}>
    <div ref={div} className="plotly-in" style={{ visibility: ready ? undefined : 'hidden' }} />
    {!ready && (children ?? <div className="plotly-wait">{state === 'failed' ? <><p>This plot needs the internet the first time.</p><Button onClick={() => { setState('wait'); setAgain(n => n + 1) }}>Try again</Button></> : <p role="status">Drawing</p>}</div>)}
  </div>
}
