import { readVisual, type Visual } from './visuals'

/*
 * Lets a small model draw. It never draws pixels: it fills in a short form, and akademiq draws that exactly.
 * The form is enforced while the model writes, so its answer can always be read. Whether it is right is another matter,
 * which the tasks below measure.
 */
export type Kind = 'plot' | 'diagram'
const text = { type: 'string' }, form = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
export const FORMS: Record<Kind, object> = {
  plot: form({ title: text, x: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, xlabel: text, ylabel: text, curves: { type: 'array', minItems: 1, maxItems: 3, items: form({ name: text, f: text }) } }),
  diagram: form({ title: text, nodes: { type: 'array', minItems: 2, maxItems: 7, items: form({ id: text, label: text }) }, edges: { type: 'array', minItems: 1, maxItems: 9, items: form({ from: text, to: text, label: text }) } }),
}
/** The examples are about other subjects than the tasks, so copying them does not help. */
export const HOW: Record<Kind, string> = {
  plot: `You describe a plot for a student as JSON. "x" is the range of the x-axis, from the smaller to the larger number. Every curve has a name and a formula "f" of x.
Formulas use only x, numbers, pi, e, + - * / ^ and brackets, and these functions: sin cos tan exp ln log2 log10 sqrt abs max min tanh. Put in numbers for all constants. Never write "y =" and never use LaTeX. Draw only the curves that are asked for.

The variable is always called x, whatever the task calls it. Useful formulas: normal density with mean m and standard deviation s: exp(-(x-m)^2/(2*s^2))/(s*sqrt(2*pi)). Sigmoid: 1/(1+exp(-x)). ReLU: max(0,x).

Example. Task: Compare sine and cosine from 0 to 6.
{"title":"Sine and cosine have the same shape","x":[0,6],"xlabel":"x","ylabel":"y","curves":[{"name":"Sine","f":"sin(x)"},{"name":"Cosine","f":"cos(x)"}]}
The example only shows the form. Never copy its content.`,
  diagram: `You describe a diagram for a student as JSON. "nodes" are the boxes, with a short "id" and a "label" of 1 to 4 words. "edges" are the arrows, and "from" and "to" are ids of nodes. An arrow can have a short label, otherwise "". Every node needs an arrow.
Steps follow each other: one arrow from each step to the next. If the steps repeat, an arrow leads from the last one back. If one thing splits into several parts or kinds, make a node for the whole thing first, with an arrow from it to every part.

Example of parts. Task: Animals are vertebrates or invertebrates.
{"title":"Two kinds of animals","nodes":[{"id":"a","label":"Animals"},{"id":"b","label":"Vertebrates"},{"id":"c","label":"Invertebrates"}],"edges":[{"from":"a","to":"b","label":""},{"from":"a","to":"c","label":""}]}

Example of steps. Task: Water evaporates from the sea, becomes clouds, and returns as rain.
{"title":"The water cycle","nodes":[{"id":"a","label":"Sea"},{"id":"b","label":"Clouds"},{"id":"c","label":"Rain"}],"edges":[{"from":"a","to":"b","label":"evaporates"},{"from":"b","to":"c","label":""},{"from":"c","to":"a","label":"flows back"}]}
The examples only show the form. Never copy their content.`,
}

/** Points that a curve must pass through, one list for each curve that must be there. */
type Points = [x: number, y: number][]
export interface Task { kind: Kind; ask: string; curves?: Points[]; /** From one box to another, directly or over others. */ ways?: [RegExp, RegExp][]; /** Ways that would be wrong. */ never?: [RegExp, RegExp][]; /** The arrows lead back to the start. */ loop?: boolean }
export const TASKS: Task[] = [
  { kind: 'plot', ask: 'The sigmoid function 1/(1+exp(-x)) from -6 to 6.', curves: [[[0, .5], [2, .8808], [-4, .018]]] },
  { kind: 'diagram', ask: 'A neural network: the input layer feeds the hidden layer, which feeds the output layer.', ways: [[/input/i, /hidden/i], [/hidden/i, /output/i]] },
  { kind: 'plot', ask: 'Compare the absolute loss and the squared loss for errors from -2 to 2.', curves: [[[-2, 2], [.5, .5], [1.5, 1.5]], [[-2, 4], [.5, .25], [1.5, 2.25]]] },
  { kind: 'diagram', ask: 'Gradient descent as a loop: compute the gradient, update the weights, check convergence, and if not converged compute the gradient again.', ways: [[/gradient/i, /update|weight/i], [/update|weight/i, /converge|check/i]], loop: true },
  { kind: 'plot', ask: 'The density of a normal distribution with mean 1 and standard deviation 2 from -5 to 7.', curves: [[[1, .1995], [3, .121], [-3, .027]]] },
  { kind: 'diagram', ask: 'A data set is split into training data, validation data and test data.', ways: [[/data ?set|^data$|full|all|original/i, /train/i], [/data ?set|^data$|full|all|original/i, /valid/i], [/data ?set|^data$|full|all|original/i, /test/i]] },
  { kind: 'plot', ask: 'The loss -ln(p) for a predicted probability p between 0.01 and 1. Use x for p.', curves: [[[.1, 2.3026], [.5, .6931], [1, 0]]] },
  { kind: 'diagram', ask: 'Machine learning divides into supervised learning and unsupervised learning. Supervised learning divides into classification and regression.', ways: [[/^machine|^ml/i, /^supervised/i], [/^machine|^ml/i, /unsupervised/i], [/^supervised/i, /classif/i], [/^supervised/i, /regress/i]], never: [[/unsupervised/i, /classif|regress/i], [/^supervised/i, /unsupervised/i]] },
]

/** Closes an answer that broke off after a complete part. */
export function whole(a: string): string {
  const open: string[] = []
  let quoted = false, best = ''
  for (let i = 0; i < a.length; i++) {
    const c = a[i]
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue }
    if (c === '"') quoted = true
    else if (c === '{') open.push('}')
    else if (c === '[') open.push(']')
    else if (c === '}' || c === ']') { if (open.pop() !== c) return best; best = a.slice(0, i + 1) + [...open].reverse().join(''); if (!open.length) return best }
  }
  return best
}
/** "-ln(p)" is a curve too: a formula whose only variable has another name than x. */
function named(f: string): string {
  const vars = [...new Set(f.match(/[a-z_]\w*(?!\w*\s*\()/gi) ?? [])].filter(v => !/^(pi|e|x)$/i.test(v)), x = /(^|[^a-z_])x(?![a-z_(])/i.test(f)
  return vars.length === 1 && !x ? f.replace(new RegExp(`(?<![\\w])${vars[0]}(?![\\w])`, 'g'), 'x') : f
}
/** Small models often write a formula like code. Only the way of writing is changed, never the meaning. */
export function read(kind: Kind, answer: string): Visual | null {
  const from = answer.indexOf('{'), body = from < 0 ? '' : whole(answer.slice(from))
  if (!body) return null
  try {
    const o = JSON.parse(body) as { curves?: { f?: unknown }[] }
    if (kind === 'plot' && Array.isArray(o.curves)) for (const c of o.curves) if (typeof c?.f === 'string') c.f = named(c.f.replace(/\b(?:Math|np|numpy|math)\.(?=[a-z])/g, ''))
    return readVisual(kind, JSON.stringify(o))
  } catch { return null }
}
/** The drawing as a block for a text. */
export function block(kind: Kind, answer: string): string | null {
  if (!read(kind, answer)) return null
  const o = JSON.parse(whole(answer.slice(answer.indexOf('{')))) as { curves?: { f: string }[]; simple?: boolean }
  // Drawn without Plotly, so that it also works offline.
  if (kind === 'plot') o.simple = true
  if (kind === 'plot') for (const c of o.curves!) c.f = named(c.f.replace(/\b(?:Math|np|numpy|math)\.(?=[a-z])/g, ''))
  return `\`\`\`${kind}\n${JSON.stringify(o)}\n\`\`\``
}
/** Whether the drawing shows what the task asked for. */
export function right(t: Task, v: Visual): boolean {
  if (v.kind === 'plot') {
    const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(.02, Math.abs(b) * .03)
    return !!t.curves && v.plot.curves.length === t.curves.length && t.curves.every(ps => v.plot.curves.some(c => ps.every(([x, y]) => x >= v.plot.x[0] - 1e-9 && x <= v.plot.x[1] + 1e-9 && near(c.f(x), y))))
  }
  if (v.kind !== 'diagram') return false
  const { nodes, edges } = v.diagram
  const reach = (id: string) => { const seen = new Set<string>(), go = [id]; for (let n = go.pop(); n !== undefined; n = go.pop()) for (const e of edges) if (e.from === n && !seen.has(e.to)) { seen.add(e.to); go.push(e.to) } return seen }
  const way = ([a, b]: [RegExp, RegExp]) => nodes.some(n => a.test(n.label) && nodes.some(m => m.id !== n.id && b.test(m.label) && reach(n.id).has(m.id)))
  return !!t.ways && t.ways.every(way) && !t.never?.some(way) && nodes.some(n => reach(n.id).has(n.id)) === !!t.loop
}
