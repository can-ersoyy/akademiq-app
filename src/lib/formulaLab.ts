/**
 * Break the formula: reads a LaTeX formula, finds what can be moved in it, and says what happens at the limits.
 * Everything runs on the device. A formula is turned into a tree and never run as code. What the reader is not
 * sure about (sums, integrals, vectors, unknown functions) gives null, so that no wrong curve is ever drawn.
 */
export type Node =
  | { t: 'num'; v: number } | { t: 'const'; v: number; tex: string } | { t: 'var'; id: string }
  | { t: 'neg'; a: Node } | { t: '+' | '-' | '*' | '^'; a: Node; b: Node }
  /** `soft`: rounding can leave a tiny rest where the denominator is really 0. */
  | { t: '/'; a: Node; b: Node; soft: boolean }
  /** Plus-minus: `flip` is minus-plus. Without `a` it is only a sign. */
  | { t: 'pm'; a: Node | null; b: Node; flip: boolean }
  | { t: 'root'; a: Node; n: Node } | { t: 'log'; a: Node; base: Node | null } | { t: 'fact'; a: Node } | { t: 'binom'; a: Node; b: Node }
  | { t: 'call'; f: string; args: Node[] }

export interface LabVar { id: string; /** For places without LaTeX. */ text: string; value: number; min: number; max: number; whole: boolean }
export interface Lab {
  tex: string; /** The left side, as LaTeX. */ name: string; expr: Node; vars: LabVar[]
  /** The variable on the horizontal axis at the start. */ axis: string
  /** It has a ±, so there are two curves. */ two: boolean
  /** What was assumed or changed while reading. */ notes: string[]
}
export type Env = Record<string, number>
export interface Issue { kind: 'zero' | 'hole' | 'root' | 'log' | 'domain' | 'power' | 'factorial'; tex: string }
export interface Callout { tone: 'bad' | 'warn' | 'info'; title: string; /** With LaTeX between $ signs. */ text: string }

const GREEK: Record<string, string> = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', hbar: 'ħ', ell: 'ℓ' }
const CALLS: Record<string, (x: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: x => (Math.abs(Math.cos(x)) < 1e-14 ? Infinity : Math.tan(x)), sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan, arsinh: Math.asinh, arcosh: Math.acosh, artanh: Math.atanh, exp: Math.exp, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
}
const SAME: Record<string, string> = { asin: 'arcsin', acos: 'arccos', atan: 'arctan', arcsinh: 'arsinh', arccosh: 'arcosh', arctanh: 'artanh', sgn: 'sign' }
const INVERSE: Record<string, string> = { sin: 'arcsin', cos: 'arccos', tan: 'arctan', sinh: 'arsinh', cosh: 'arcosh', tanh: 'artanh' }
/** All that is read as a function. The ones that are no single call are put together from others. */
const FUNCTIONS = new Set([...Object.keys(CALLS), ...Object.keys(SAME), 'cot', 'sec', 'csc', 'ln', 'log', 'lg', 'ld', 'lb', 'max', 'min'])
const BUILT_IN = new Set(['sin', 'cos', 'tan', 'sinh', 'cosh', 'tanh', 'arcsin', 'arccos', 'arctan', 'exp', 'max', 'min'])

const num = (v: number): Node => ({ t: 'num', v })
const E: Node = { t: 'const', v: Math.E, tex: 'e' }
const isE = (n: Node) => n.t === 'const' && n.tex === 'e'
const kids = (n: Node): Node[] => ('args' in n ? n.args : [('a' in n ? n.a : null), ('b' in n ? n.b : null), n.t === 'root' ? n.n : null, n.t === 'log' ? n.base : null].filter((x): x is Node => !!x))
const some = (n: Node, test: (n: Node) => boolean): boolean => test(n) || kids(n).some(k => some(k, test))
const over = (a: Node, b: Node): Node => ({ t: '/', a, b, soft: some(b, n => n.t === '+' || n.t === '-' || n.t === 'call' || n.t === 'pm') })
/** Every variable of a tree, in the order in which they are read. */
export function varsOf(n: Node, out: string[] = []): string[] { if (n.t === 'var' && !out.includes(n.id)) out.push(n.id); for (const k of kids(n)) varsOf(k, out); return out }
const count = (n: Node, id: string): number => (n.t === 'var' && n.id === id ? 1 : 0) + kids(n).reduce((s, k) => s + count(k, id), 0)

class Unreadable extends Error {}
const no = (): never => { throw new Unreadable() }

/* ---------- Reading ---------- */

/** Reads one expression, without an equals sign. Throws when anything in it is not known. */
class Reader {
  private i = 0
  constructor(private s: string, private notes: Set<string>) {}
  all(): Node { const n = this.sum(false); this.space(); return this.i < this.s.length ? no() : n }
  private space() { while (this.s[this.i] === ' ' || this.s[this.i] === '\n' || this.s[this.i] === '\t') this.i++ }
  private look(re: RegExp): RegExpExecArray | null { this.space(); const r = new RegExp(re.source, 'y'); r.lastIndex = this.i; return r.exec(this.s) }
  private eat(re: RegExp): RegExpExecArray | null { const m = this.look(re); if (m) this.i += m[0].length; return m }
  private need(re: RegExp) { return this.eat(re) ?? no() }
  /** The text between the bracket that comes now and the one that closes it. */
  private inside(open: string, close: string): string {
    this.space(); if (this.s[this.i] !== open) no()
    let depth = 0
    for (let j = this.i; j < this.s.length; j++) {
      if (this.s[j] === '\\') { j++; continue }
      if (this.s[j] === open) depth++; else if (this.s[j] === close && !--depth) { const text = this.s.slice(this.i + 1, j); this.i = j + 1; return text }
    }
    return no()
  }
  private part = (text: string) => new Reader(text, this.notes).all()
  /** What a command or ^ takes: a group, one digit, one letter or one command. */
  private one(): string { this.space(); return this.s[this.i] === '{' ? this.inside('{', '}') : this.need(/\\[a-zA-Z]+|[0-9a-zA-Z*]/)[0] }

  /** `bars`: inside |…|, where the next bar closes. */
  private sum(bars: boolean): Node {
    let a: Node
    const sign = this.eat(/\\pm(?![a-zA-Z])|\\mp(?![a-zA-Z])|[-+]/)?.[0], first = this.product(bars)
    a = sign === '-' ? { t: 'neg', a: first } : sign === '\\pm' || sign === '\\mp' ? { t: 'pm', a: null, b: first, flip: sign === '\\mp' } : first
    for (let m; (m = this.eat(/\\pm(?![a-zA-Z])|\\mp(?![a-zA-Z])|[-+]/)); ) { const b = this.product(bars); a = m[0] === '+' || m[0] === '-' ? { t: m[0], a, b } : { t: 'pm', a, b, flip: m[0] === '\\mp' } }
    return a
  }
  private product(bars: boolean): Node {
    let a = this.signed(bars)
    for (;;) {
      if (this.eat(/\\cdot(?![a-zA-Z])|\\times(?![a-zA-Z])|\*/)) a = { t: '*', a, b: this.signed(bars) }
      else if (this.eat(/\\div(?![a-zA-Z])|\//)) {
        // 1/2 m v² is a half of it, but RT/pV has both below.
        const plain = a.t === 'num'; let b = this.signed(bars)
        if (!(plain && b.t === 'num')) while (this.starts(bars)) b = { t: '*', a: b, b: this.factor(bars) }
        a = over(a, b)
      } else if (this.starts(bars)) {
        // Two numbers side by side, or a number with a unit.
        if (this.look(/\d/) || (a.t === 'num' && this.look(/\\(?:text|mathrm)\{[^}]*\}(?!\s*[_(])/))) no()
        a = { t: '*', a, b: this.factor(bars) }
      } else return a
    }
  }
  private signed(bars: boolean): Node { return this.eat(/-/) ? { t: 'neg', a: this.signed(bars) } : this.factor(bars) }
  private starts(bars: boolean) { return !!this.look(bars ? /[0-9a-zA-Z({[]|\\(?!cdot|times|div|pm|mp|rvert|rfloor|rceil)[a-zA-Z]/ : /[0-9a-zA-Z({[|]|\\(?!cdot|times|div|pm|mp|rvert|rfloor|rceil)[a-zA-Z]/) }

  private factor(bars: boolean): Node {
    let a = this.atom(bars)
    for (;;) {
      if (this.eat(/!/)) { a = { t: 'fact', a }; continue }
      if (this.eat(/\\%/)) { a = over(a, num(100)); continue }
      if (!this.eat(/\^/)) return a
      const up = this.one().trim()
      if (/^\{?\\circ\}?$/.test(up)) { a = { t: '*', a, b: over({ t: 'const', v: Math.PI, tex: '\\pi' }, num(180)) }; continue }
      // A transposed, conjugated or numbered thing is no power.
      if (/^(\*|\\top|\\ast|\\dagger|\\prime|\\mathsf.*|\\intercal|\(.*\))$/.test(up) && !/^\(.*[-+*/].*\)$/.test(up) || (up === 'T' && a.t === 'var')) no()
      a = { t: '^', a, b: this.part(up) }
    }
  }
  private atom(bars: boolean): Node {
    this.space()
    const c = this.s[this.i] ?? no()
    const n = this.eat(/\d+(?:\.\d+)?|\.\d+/); if (n) return num(Number(n[0]))
    if (c === '(') return this.part(this.inside('(', ')'))
    if (c === '[') return this.part(this.inside('[', ']'))
    if (c === '{') return this.part(this.inside('{', '}'))
    if (c === '|' && !bars) { this.i++; const a = this.sum(true); this.need(/\|/); return { t: 'call', f: 'abs', args: [a] } }
    const cmd = this.look(/\\([a-zA-Z]+)/)?.[1]
    if (cmd === 'frac') {
      this.i += 5; const top = this.one(), low = this.one()
      if (/^\s*(d|\\partial|\\mathrm\{d\})/.test(top) && /^\s*(d\s*[a-zA-Z\\]|\\partial|\\mathrm\{d\})/.test(low)) no()
      return over(this.part(top), this.part(low))
    }
    if (cmd === 'binom') { this.i += 6; return { t: 'binom', a: this.part(this.one()), b: this.part(this.one()) } }
    if (cmd === 'sqrt') { this.i += 5; const n = this.look(/\[/) ? this.part(this.inside('[', ']')) : num(2); return { t: 'root', a: this.part(this.one()), n } }
    for (const [open, close, f] of [['lvert', 'rvert', 'abs'], ['lfloor', 'rfloor', 'floor'], ['lceil', 'rceil', 'ceil']]) if (cmd === open) { this.i += open.length + 1; const a = this.sum(false); this.need(new RegExp(`\\\\${close}`)); return { t: 'call', f, args: [a] } }
    if (cmd === 'pi') { this.i += 3; if (this.look(/_/)) no(); return { t: 'const', v: Math.PI, tex: '\\pi' } }
    const word = this.look(/\\(?:mathrm|text|operatorname|textrm|mathit)\*?\{\s*([a-zA-Z]+)\s*\}/)
    const fn = word ? word[1] : cmd
    if (fn && FUNCTIONS.has(fn)) { this.i += word ? word[0].length : fn.length + 1; return this.call(fn, bars) }
    if (c === 'e' && !this.look(/e\s*(_|')/)) { this.i++; return E }
    return this.symbol()
  }
  private call(name: string, bars: boolean): Node {
    let f = SAME[name] ?? name, base: Node | null = null, power: Node | null = null
    for (let m; (m = this.eat(/[_^]/)); ) { const x = this.part(this.one()); if (m[0] === '^') power = x; else if (f === 'log') base = x; else no() }
    if (f === 'max' || f === 'min') {
      if (power) no()
      const text = this.look(/\{/) ? no() : this.inside('(', ')'), args = splitTop(text, ',').map(this.part)
      return args.length < 2 ? no() : { t: 'call', f, args }
    }
    // sin^{-1} is the inverse function, not 1/sin.
    if (power?.t === 'neg' && power.a.t === 'num' && power.a.v === 1) { f = INVERSE[f] ?? no(); power = null }
    let a: Node
    if (this.look(/[({[]/)) a = this.atom(bars)
    else {
      // sin 2πft takes all of it, sin x cos x does not.
      a = this.signed(bars)
      while (this.starts(bars) && !this.look(/[({[|]|e(?![_'])/) && !FUNCTIONS.has(this.look(/\\(?:operatorname\{)?([a-zA-Z]+)/)?.[1] ?? '')) a = { t: '*', a, b: this.factor(bars) }
    }
    const of = (f: string): Node => ({ t: 'call', f, args: [a] })
    let out: Node
    if (f === 'log' || f === 'ln' || f === 'lg' || f === 'ld' || f === 'lb') {
      if (f === 'log' && !base) this.notes.add('$\\log$ without a base is read as the natural logarithm.')
      out = { t: 'log', a, base: f === 'lg' ? num(10) : f === 'ld' || f === 'lb' ? num(2) : base }
    } else out = f === 'cot' ? over(of('cos'), of('sin')) : f === 'sec' ? over(num(1), of('cos')) : f === 'csc' ? over(num(1), of('sin')) : of(f)
    return power ? { t: '^', a: out, b: power } : out
  }
  /** One letter, Greek letter or upright word, with its accent, index and primes. */
  private name(): string {
    const accent = this.eat(/\\(bar|hat|tilde|dot|ddot|overline|mathcal|widehat|widetilde)(?![a-zA-Z])/)
    if (accent) return `\\${accent[1]}{${this.one()}}`
    const word = this.eat(/\\(?:mathrm|text|operatorname|textrm|mathit)\{\s*([a-zA-Z]+)\s*\}/)
    if (word) return word[1] === 'd' ? no() : `\\mathrm{${word[1]}}`
    // SSR and TP are one quantity, but RT and mgh are products.
    const run = this.eat(/[A-Z]{3,}|[TF][PN](?![A-Z])/); if (run) return `\\mathrm{${run[0]}}`
    const greek = this.eat(/\\([a-zA-Z]+)/)
    if (greek) {
      if (greek[1] === 'Delta' || greek[1] === 'delta' && this.look(/[a-zA-Z]/)) return `\\${greek[1]} ${this.name()}`
      return Object.hasOwn(GREEK, greek[1]) ? greek[0] : no()
    }
    return this.need(/[a-zA-Z]/)[0]
  }
  private symbol(): Node {
    let id = this.name()
    if (this.eat(/_/)) id += `_{${this.one().replace(/\s+/g, ' ').trim()}}`
    const primes = this.eat(/'+/); if (primes) id += primes[0]
    // f(x) is a function nobody told us, a(b + c) is a product.
    const open = this.look(/[([]/)
    if (open) {
      const at = this.i, arg = this.inside(open[0], open[0] === '(' ? ')' : ']').trim(); this.i = at
      const unknown = /^(f|\\(var)?phi|\\Phi|\\(P|p)si|\\Gamma)(_|'|$)/.test(id) || (id === '\\sigma' && !arg.includes('^')) || id.endsWith("'")
      if (unknown || arg.includes(',') || /^\\?[a-zA-Z]+(_(\w|\{[^}]*\}))?$/.test(arg) || /^\d+$/.test(arg)) no()
    }
    return { t: 'var', id }
  }
}

/** Cuts at a sign that is not inside brackets. */
function splitTop(s: string, by: string): string[] {
  const out: string[] = []; let depth = 0, from = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') { i++; continue }
    if ('({['.includes(c)) depth++; else if (')}]'.includes(c)) depth--; else if (c === by && !depth) { out.push(s.slice(from, i)); from = i + 1 }
  }
  return [...out, s.slice(from)]
}
/** The same formula without what is only there for the look, one piece for each line or statement. */
function statements(tex: string): string[] {
  let s = tex.trim().replace(/\\(?:tag|label)\*?\{[^}]*\}/g, '').replace(/\\(?:nonumber|notag)(?![a-zA-Z])/g, '')
  s = s.replace(/\\(?:begin|end)\{(?:aligned|align|equation|gather|gathered|split)\*?\}/g, '').trim()
  const box = /^\\boxed\s*\{([\s\S]*)\}[.,;]?$/.exec(s); if (box) s = box[1]
  return s.split(/\\\\(?:\[[^\]]*\])?/).flatMap(line => line
    .replace(/\\\\/g, ' ').replace(/(?<!\\)&/g, ' ').replace(/\{\s*,\s*\}/g, '.')
    .replace(/\\(?:left|right|middle|[bB]igg?[lrm]?)(?![a-zA-Z])\s*\.?/g, '').replace(/\\(?:displaystyle|textstyle|scriptstyle|limits|nolimits)(?![a-zA-Z])/g, '')
    .replace(/\\[dtc]frac(?![a-zA-Z])/g, '\\frac').replace(/\\(?:mathrm|text)\{\s*e\s*\}/g, 'e').replace(/\\lbrack/g, '[').replace(/\\rbrack/g, ']')
    .replace(/\\(?:overset|stackrel)\{[^{}]*\}\{\s*=\s*\}/g, '=').replace(/:=|\\(?:coloneqq|equiv|approx|simeq|cong)(?![a-zA-Z])/g, '=').replace(/π/g, '\\pi ').replace(/[−–]/g, '-').replace(/[·×]/g, '\\cdot ')
    .split(/\\q?quad(?![a-zA-Z])|\\(?:Long|long)?(?:[rR]ightarrow|eftrightarrow|iff|implies)(?![a-zA-Z])|\\(?:Rightarrow|iff|implies)(?![a-zA-Z])|\\text\{(?=\s|(?:for|if|where|with|für|wenn|falls|mit)\b)/))
    .map(p => p.replace(/\\[,;:! ]|~/g, ' ').replace(/(\d) (?=\d{3}(?!\d))/g, '$1'))
    .flatMap(p => (/\d,\d/.test(p) ? [p] : splitTop(p, ',').flatMap(q => splitTop(q, ';')))).map(p => p.trim().replace(/[.:]+$/, '').trim()).filter(Boolean)
}

/** Brings one variable that stands in `side` alone to one side: `side` = `other` becomes id = the result. */
function isolate(side: Node, other: Node, id: string): Node | null {
  for (;;) {
    if (side.t === 'var') return side.id === id ? other : null
    const s: Node = side, inA = 'a' in s && !!s.a && count(s.a, id) > 0
    switch (s.t) {
      case 'neg': other = { t: 'neg', a: other }; side = s.a; break
      case '+': other = { t: '-', a: other, b: inA ? s.b : s.a }; side = inA ? s.a : s.b; break
      case '-': other = inA ? { t: '+', a: other, b: s.b } : { t: '-', a: s.a, b: other }; side = inA ? s.a : s.b; break
      case '*': other = over(other, inA ? s.b : s.a); side = inA ? s.a : s.b; break
      case '/': other = inA ? { t: '*', a: other, b: s.b } : over(s.a, other); side = inA ? s.a : s.b; break
      case '^':
        if (!inA) { other = isE(s.a) ? { t: 'log', a: other, base: null } : over({ t: 'log', a: other, base: null }, { t: 'log', a: s.a, base: null }); side = s.b; break }
        if (s.b.t !== 'num' || !Number.isInteger(s.b.v) || s.b.v < 1 || some(other, n => n.t === 'pm')) return null
        other = { t: 'root', a: other, n: s.b }; if (s.b.v % 2 === 0) other = { t: 'pm', a: null, b: other, flip: false }
        side = s.a; break
      case 'root': if (!inA) return null; other = { t: '^', a: other, b: s.n }; side = s.a; break
      default: return null
    }
  }
}

const AXES = ['x', 't', 'z', '\\theta', '\\varphi', '\\phi', 's', 'u', 'r', 'k', 'n', '\\omega', 'f', 'v']
const cache = new Map<string, Lab | null>()
/** What can be played with in a formula, or null when it cannot be read for sure. */
export function readFormula(tex: string): Lab | null {
  const had = cache.get(tex); if (had !== undefined) return had
  let lab: Lab | null = null
  if (tex.length < 600) for (const s of statements(tex)) { try { lab = statement(tex, s) } catch (e) { if (!(e instanceof Unreadable)) throw e } if (lab) break }
  if (cache.size > 500) cache.clear()
  cache.set(tex, lab)
  return lab
}
/** An equation, or an expression in which something is calculated. */
function statement(tex: string, s: string): Lab | null {
  const sides = splitTop(s, '=').map(x => x.trim()), notes = new Set<string>()
  if (sides.some(x => !x) && sides.length < 3 && sides[0]) return null
  if (/[<>]|\\(?:leq?|geq?|neq?|ll|gg|sim|propto|in|to|mapsto|forall|exists)(?![a-zA-Z])/.test(s.replace(/_\{[^{}]*\}/g, ''))) return null
  const read = (x: string) => { const mine = new Set<string>(); try { const n = new Reader(x, mine).all(); return { n, mine } } catch (e) { if (e instanceof Unreadable) return null; throw e } }
  if (sides.length === 1) { const r = read(s); return r && make(tex, s, r.n, [], [...r.mine]) }
  const left = sides[0]
  // f(x), P(X = k), E_{kin}, MSE: only a name for the result.
  const called = /^(?:\\?[a-zA-Z]+|\\[a-zA-Z]+\s*\{[^{}]*\})\s*(?:_\s*(?:\w|\\[a-zA-Z]+|\{[^{}]*\})|\^\s*\{\([^{}]*\)\}|')*\s*(?:[([]([^()[\]]*)[)\]])?$/.exec(left)
  const word = /^[A-Z]{2,}$/.test(left) && left !== 'PV', lhs = left ? read(left) : null
  const isName = word || lhs?.n.t === 'var' || (!!called && (called[1] !== undefined ? !/[-+*/^\d]|\\cdot/.test(called[1]) || !lhs : !lhs))
  let right: ReturnType<typeof read> = null
  for (const x of sides.slice(1)) { const r = read(x); if (r && (!right || (!varsOf(right.n).length && varsOf(r.n).length))) right = r }
  if (!right) return null
  const free = varsOf(right.n), mine = lhs && !isName ? varsOf(lhs.n) : []
  right.mine.forEach(n => notes.add(n))
  if (free.length && (isName || mine.length < 2)) {
    // x = cos x is a question, not a function.
    if (lhs?.n.t === 'var' && free.includes(lhs.n.id)) return null
    const args = called?.[1]?.split(/[,;|=]/).map(a => a.trim()) ?? []
    return make(tex, left, right.n, args, [...notes])
  }
  if (isName || !lhs || !mine.length) return null
  lhs.mine.forEach(n => notes.add(n))
  if (free.length === 1 && !free.some(f => mine.includes(f)) && sides.length === 2) return make(tex, sides[1], lhs.n, [], [...notes])
  const once = (id: string) => count(lhs.n, id) + count(right!.n, id) === 1
  const aim = free.length ? mine.find(once) : AXES.find(id => mine.includes(id) && once(id) && mine.length > 1)
  const alone = aim && isolate(lhs.n, right.n, aim)
  if (aim && alone) { const lab = make(tex, aim, alone, [], [...notes, `Solved for $${aim}$: $${aim} = ${toTex(alone)}$`]); if (lab) return lab }
  const zero = right.n.t === 'num' && right.n.v === 0
  return make(tex, zero ? left : `${left} - (${sides[1]})`, zero ? lhs.n : { t: '-', a: lhs.n, b: right.n }, [], [...notes, 'The equation is true where the curve crosses 0.'])
}

const WHOLE = new Set(['n', 'N', 'k'])
function make(tex: string, name: string, expr: Node, args: string[], notes: string[]): Lab | null {
  const ids = varsOf(expr)
  if (!ids.length || ids.length > 8 || expr.t === 'var' || (expr.t === 'neg' && expr.a.t === 'var')) return null
  // Complex numbers have no curve here.
  const isI = (n: Node) => n.t === 'var' && (n.id === 'i' || n.id === 'j')
  if (some(expr, n => (n.t === '^' && isE(n.a) && some(n.b, isI)) || (n.t === '*' && [n.a, n.b].some(isI) && [n.a, n.b].some(m => m.t === 'var' && m.id === '\\omega')))) return null
  const counted = new Set<string>(); some(expr, n => { if (n.t === 'fact' || n.t === 'binom') varsOf(n, []).forEach(v => counted.add(v)); return false })
  if (counted.size) notes = [...notes, 'Between whole numbers, factorials follow the gamma function.']
  const axis = args.find(a => ids.includes(a)) ?? AXES.find(a => ids.includes(a)) ?? ids[ids.length - 1]
  const vars = ids.map((id): LabVar => {
    const range: [number, number] = id !== axis ? [-10, 10] : id === 't' || WHOLE.has(id) || counted.has(id) ? [0, 10] : id === 'x' || id === 'z' || id === 'u' ? [-5, 5] : [-10, 10]
    return { id, text: plainText(id), value: 1, min: range[0], max: range[1], whole: counted.has(id) }
  })
  const lab: Lab = { tex, name, expr, vars, axis, two: some(expr, n => n.t === 'pm'), notes }
  start(lab)
  return lab
}
/** Finds values to start with where the formula works and its curve is not flat. */
function start(lab: Lab) {
  const FIXED: Env = { g: 9.81, n: 5, N: 5, k: 2, p: 0.5 }
  const patterns = [[1], [1, 2], [2, 1], [1, 3], [3, 1], [2, 3, 1], [5, 2, 1], [1, 5, 2], [0.5], [1, 0.5, 2]]
  const axis = lab.vars.find(v => v.id === lab.axis)!, rest = lab.vars.filter(v => v !== axis)
  let best: { score: number; env: Env } | null = null
  for (const p of patterns) {
    let i = 0
    const env: Env = Object.fromEntries(rest.map(v => [v.id, FIXED[v.id] ?? (v.whole ? 3 : p[i++ % p.length])]))
    const ys = spread(axis.min, axis.max, 40).map(x => evaluate(lab, { ...env, [axis.id]: x })).filter(y => Number.isFinite(y))
    const score = ys.length / 41 + (ys.some(y => Math.abs(y - ys[0]) > 1e-9) ? 1 : 0)
    if (!best || score > best.score + 1e-9) best = { score, env }
    if (best.score >= 2) break
  }
  const env = best!.env
  const at = [1, 2, 3, 4, 0.5, -1, -2].find(x => { const y = evaluate(lab, { ...env, [axis.id]: x }); return Number.isFinite(y) && Math.abs(y) > 1e-9 }) ?? 1
  for (const v of lab.vars) { v.value = v === axis ? at : env[v.id]; const r = widen(v, v.value); v.min = r.min; v.max = r.max }
}
/** n + 1 even steps, which hit 0 exactly in a range around it. */
export const spread = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => (a * (n - i) + b * i) / n)
/** A slider range that has room for the value. It only ever grows, so that the handle does not run away. */
export function widen(r: { min: number; max: number }, value: number): { min: number; max: number } {
  if (value >= r.min && value <= r.max || !Number.isFinite(value)) return { min: r.min, max: r.max }
  const far = Math.max(Math.abs(value), Math.abs(r.min), Math.abs(r.max)), p = 10 ** Math.floor(Math.log10(far)), size = [1, 2, 5, 10].map(k => k * p).find(k => k >= far * (1 - 1e-12)) ?? far
  return { min: r.min < 0 || value < 0 ? -size : 0, max: size }
}
export const startValues = (lab: Lab): Env => Object.fromEntries(lab.vars.map(v => [v.id, v.value]))

/* ---------- Calculating ---------- */

/** The factorial for every number, by the approximation of Lanczos. Infinite at the negative whole numbers. */
function factorial(x: number): number {
  if (Number.isInteger(x)) { if (x < 0) return Infinity; if (x > 170) return Infinity; let r = 1; for (let i = 2; i <= x; i++) r *= i; return r }
  if (x < -0.5) return Math.PI / (Math.sin(Math.PI * -x) * factorial(-x - 1))
  const c = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7], t = x + 7.5
  const s = c.reduce((sum, k, i) => sum + k / (x + i + 1), 0.99999999999980993)
  return Math.sqrt(2 * Math.PI) * Math.pow(t, x + 0.5) * Math.exp(-t) * s
}
function binomial(n: number, k: number): number {
  if (Number.isInteger(n) && Number.isInteger(k) && n >= 0) { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= Math.min(k, n - k); i++) r = (r * (n - Math.min(k, n - k) + i)) / i; return r }
  return factorial(n) / (factorial(k) * factorial(n - k))
}
const odd = (n: number) => Number.isInteger(n) && Math.abs(n % 2) === 1

function run(n: Node, env: Env, minus: boolean, issues?: Issue[]): number {
  const go = (m: Node) => run(m, env, minus, issues), say = (kind: Issue['kind'], of: Node) => { if (issues && !issues.some(i => i.kind === kind && i.tex === toTex(of))) issues.push({ kind, tex: toTex(of) }) }
  switch (n.t) {
    case 'num': case 'const': return n.v
    case 'var': return env[n.id] ?? NaN
    case 'neg': return -go(n.a)
    case '+': return go(n.a) + go(n.b)
    case '-': return go(n.a) - go(n.b)
    case '*': return go(n.a) * go(n.b)
    case 'pm': { const a = n.a ? go(n.a) : 0, b = go(n.b); return minus !== n.flip ? a - b : a + b }
    case '/': {
      const a = go(n.a); let b = go(n.b)
      if (n.soft && Math.abs(b) < 1e-14) b = 0
      if (b === 0) { const hole = Math.abs(a) < 1e-14; say(hole ? 'hole' : 'zero', n.b); return hole ? NaN : a / b }
      return a / b
    }
    case '^': {
      const a = go(n.a), b = go(n.b), r = Math.pow(a, b)
      if (a === 0 && b < 0) say('zero', n.a)
      if (a < 0 && Number.isNaN(r) && !Number.isNaN(b)) { if (n.b.t === '/' && n.b.a.t === 'num' && n.b.b.t === 'num' && odd(n.b.b.v)) return Math.pow(-a, b) * (odd(n.b.a.v) ? -1 : 1); say('power', n.a) }
      return r
    }
    case 'root': {
      const a = go(n.a), k = go(n.n)
      if (k === 0) { say('zero', n.n); return NaN }
      if (a < 0) { if (odd(k)) return -Math.pow(-a, 1 / k); say('root', n.a); return NaN }
      return k === 2 ? Math.sqrt(a) : k === 3 ? Math.cbrt(a) : Math.pow(a, 1 / k)
    }
    case 'log': {
      const a = go(n.a), b = n.base ? go(n.base) : Math.E
      if (a <= 0) say('log', n.a)
      if (n.base && (b <= 0 || b === 1)) { say('domain', n.base); return NaN }
      return b === Math.E ? Math.log(a) : b === 10 ? Math.log10(a) : b === 2 ? Math.log2(a) : Math.log(a) / Math.log(b)
    }
    case 'fact': { const a = go(n.a); if (a < 0 && Number.isInteger(a)) say('factorial', n.a); return factorial(a) }
    case 'binom': return binomial(go(n.a), go(n.b))
    case 'call': {
      const args = n.args.map(go)
      if (n.f === 'max') return Math.max(...args)
      if (n.f === 'min') return Math.min(...args)
      const r = CALLS[n.f](args[0])
      if (!Number.isNaN(args[0]) && (Number.isNaN(r) || (n.f === 'artanh' && !Number.isFinite(r)))) say('domain', n.args[0])
      if (n.f === 'tan' && r === Infinity) say('zero', { t: 'call', f: 'cos', args: n.args })
      return r
    }
  }
}
/** The value of the formula. NaN where it has none, infinite at a pole or when it is too large. `minus`: the lower branch of a ±. */
export const evaluate = (lab: Lab, env: Env, minus = false) => run(lab.expr, env, minus)
/** The value, and every place in the formula that is not allowed with these numbers. */
export function inspect(lab: Lab, env: Env, minus = false): { value: number; issues: Issue[] } { const issues: Issue[] = [], value = run(lab.expr, env, minus, issues); return { value, issues } }

/* ---------- Writing ---------- */

/** A number for people. */
export const short = (n: number): string => (n === 0 ? '0' : !Number.isFinite(n) ? (Number.isNaN(n) ? 'undefined' : n > 0 ? '∞' : '−∞') : Math.abs(n) >= 1e6 || Math.abs(n) < 1e-3 ? n.toExponential(2).replace(/\.?0+e/, 'e').replace('e+', 'e') : String(Number(n.toPrecision(5)))).replace('-', '−')
const numTex = (n: number) => { const [a, e] = short(n).replace(/−/g, '-').split('e'); return !Number.isFinite(n) ? '?' : e ? `${a}\\cdot 10^{${e}}` : a }
const rank = (n: Node, env?: Env): number => (n.t === '+' || n.t === '-' || n.t === 'pm' ? 1 : n.t === 'neg' ? 2 : n.t === '*' ? 3 : n.t === '^' ? 4 : n.t === 'var' && env ? (env[n.id] < 0 ? 2 : /e/.test(short(env[n.id])) ? 3 : 5) : n.t === 'num' && n.v < 0 ? 2 : n.t === 'call' || n.t === 'log' ? 4 : 5)
/** A tree as LaTeX again. With `env`, the numbers stand in the places of the variables. */
export function toTex(n: Node, env?: Env): string {
  const w = (m: Node, least = 0) => { const s = toTex(m, env); return rank(m, env) < least ? `\\left(${s}\\right)` : s }
  switch (n.t) {
    case 'num': return numTex(n.v)
    case 'const': return n.tex
    case 'var': return env ? numTex(env[n.id]) : n.id
    case 'neg': return `-${w(n.a, 3)}`
    case '+': return `${w(n.a)} + ${w(n.b, 3)}`
    case '-': return `${w(n.a)} - ${w(n.b, 3)}`
    case 'pm': return `${n.a ? w(n.a) + ' ' : ''}${n.flip ? '\\mp' : '\\pm'} ${w(n.b, 3)}`
    case '*': { const a = w(n.a, 3), b = w(n.b, 3); return a + (env || /^[-\d]/.test(b) ? ' \\cdot ' : ' ') + b }
    case '/': return `\\frac{${w(n.a)}}{${w(n.b)}}`
    case '^': return `{${w(n.a, 5)}}^{${w(n.b)}}`
    case 'root': return n.n.t === 'num' && n.n.v === 2 ? `\\sqrt{${w(n.a)}}` : `\\sqrt[${w(n.n)}]{${w(n.a)}}`
    case 'log': return `${n.base ? `\\log_{${w(n.base)}}` : '\\ln'}\\left(${w(n.a)}\\right)`
    case 'fact': return `${w(n.a, 5)}!`
    case 'binom': return `\\binom{${w(n.a)}}{${w(n.b)}}`
    case 'call': return n.f === 'abs' ? `\\left|${w(n.args[0])}\\right|` : n.f === 'floor' ? `\\lfloor ${w(n.args[0])}\\rfloor` : n.f === 'ceil' ? `\\lceil ${w(n.args[0])}\\rceil` : `${BUILT_IN.has(n.f) ? '\\' + n.f : `\\operatorname{${n.f}}`}\\left(${n.args.map(a => w(a)).join(', ')}\\right)`
  }
}
/** A symbol without LaTeX, for menus and the axes of the plot. */
export function plainText(tex: string): string {
  const marks: Record<string, string> = { bar: '\u0304', overline: '\u0304', hat: '\u0302', widehat: '\u0302', tilde: '\u0303', widetilde: '\u0303', dot: '\u0307', ddot: '\u0308' }
  return tex.replace(/\\(?:mathrm|text|operatorname|textrm|mathit|mathcal)\{([^{}]*)\}/g, '$1').replace(/\\([a-zA-Z]+)\{((?:[^{}\\]|\\[a-zA-Z]+)*)\}/g, (all, m, x) => (Object.hasOwn(marks, m) ? x + marks[m] : all))
    .replace(/\\Delta\s*/g, 'Δ').replace(/\\([a-zA-Z]+)\s*/g, (_, g) => (Object.hasOwn(GREEK, g) ? GREEK[g] : g))
    .replace(/_\{?(\d+)\}?/g, (_, d: string) => [...d].map(c => '₀₁₂₃₄₅₆₇₈₉'[Number(c)]).join('')).replace(/_\{([^{}]*)\}/g, '_$1').replace(/[{}]/g, '')
}

/* ---------- What happens at the limits ---------- */

/** The places on the axis where a denominator is 0. `hole`: the top is 0 there too. */
export function poles(lab: Lab, env: Env, axis: string, min: number, max: number): { x: number; hole: boolean; tex: string }[] {
  const lows: { top: Node; low: Node }[] = []
  some(lab.expr, n => {
    if (n.t === '/') lows.push({ top: n.a, low: n.b })
    if (n.t === '^' && !count(n.b, axis) && run(n.b, env, false) < 0) lows.push({ top: num(1), low: n.a })
    if (n.t === 'call' && n.f === 'tan') lows.push({ top: num(1), low: { t: 'call', f: 'cos', args: n.args } })
    return false
  })
  const xs = spread(min, max, 400), out: { x: number; hole: boolean; tex: string }[] = [], span = max - min
  for (const { top, low } of lows) {
    if (!count(low, axis)) continue
    const f = (x: number) => run(low, { ...env, [axis]: x }, false), ys = xs.map(f), big = Math.max(...ys.filter(Number.isFinite).map(Math.abs), 0)
    if (!big || ys.filter(y => y === 0).length > 100) continue
    const add = (x: number) => {
      if (Math.abs(f(x)) > big * 1e-6) return
      if (Math.abs(x) < span * 1e-9) x = 0
      if (out.some(p => Math.abs(p.x - x) < span * 1e-6)) return
      out.push({ x, hole: Math.abs(run(top, { ...env, [axis]: x }, false)) < 1e-6 * Math.max(1, Math.abs(run(top, { ...env, [axis]: x + span / 50 }, false))), tex: toTex(low) })
    }
    for (let i = 0; i < ys.length; i++) {
      if (ys[i] === 0) { add(xs[i]); continue }
      if (i && ys[i - 1] * ys[i] < 0) { let a = xs[i - 1], b = xs[i]; for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (f(a) * f(m) <= 0) b = m; else a = m } add((a + b) / 2) }
      // A square touches 0 without crossing it.
      else if (i > 1 && ys[i - 1] !== 0 && Math.abs(ys[i - 1]) <= Math.abs(ys[i]) && Math.abs(ys[i - 1]) <= Math.abs(ys[i - 2]) && ys[i - 2] * ys[i] > 0) { let a = xs[i - 2], b = xs[i]; for (let k = 0; k < 80; k++) { const p = a + (b - a) / 3, q = b - (b - a) / 3; if (Math.abs(f(p)) < Math.abs(f(q))) b = q; else a = p } if (Math.abs(f((a + b) / 2)) < big * 1e-12) add((a + b) / 2) }
    }
  }
  return out.sort((a, b) => a.x - b.x)
}

const WHY: Record<Issue['kind'], (tex: string) => { title: string; text: string }> = {
  zero: t => ({ title: 'Division by zero', text: `$${t}$ is 0 and stands in a denominator, so there is no value.` }),
  hole: t => ({ title: 'Zero over zero', text: `The top and $${t}$ below it are both 0. Only a limit can say what belongs here.` }),
  root: t => ({ title: 'Root of a negative number', text: `$${t}$ is below 0, so there is no real root.` }),
  log: t => ({ title: 'Outside the logarithm', text: `$${t}$ is not above 0, where a logarithm has no value.` }),
  domain: t => ({ title: 'Outside the domain', text: `$${t}$ has a value that this function does not take.` }),
  power: t => ({ title: 'Power of a negative number', text: `$${t}$ is below 0 and its exponent is not whole, so there is no real value.` }),
  factorial: t => ({ title: 'Factorial of a negative number', text: `$${t}$ is a negative whole number, which has no factorial.` }),
}
/** What is worth knowing about these numbers, the most important first. Compared with the values at the start. */
export function callouts(lab: Lab, env: Env, axis: string, min: number, max: number): Callout[] {
  const out: Callout[] = [], start = { ...startValues(lab) }, { value, issues } = inspect(lab, env)
  if (issues.length && !Number.isFinite(value)) for (const i of issues.slice(0, 2)) out.push({ tone: 'bad', ...WHY[i.kind](i.tex) })
  else if (!Number.isFinite(value)) out.push({ tone: 'bad', title: 'Too large', text: 'The value is beyond every number that a computer can hold here.' })
  const xs = spread(min, max, 200), at = (e: Env) => xs.map(x => evaluate(lab, { ...e, [axis]: x })), now = at(env), then = at(start)
  const good = now.filter(Number.isFinite), gaps = now.filter(Number.isNaN).length
  const found = poles(lab, env, axis, min, max), walls = found.filter(p => !p.hole), holes = found.filter(p => p.hole)
  const places = (ps: { x: number }[]) => ps.slice(0, 3).map(p => `$${axis} = ${numTex(Number(p.x.toFixed(6)))}$`).join(', ') + (ps.length > 3 ? ` and ${ps.length - 3} more` : '')
  if (!good.length) out.push({ tone: 'bad', title: 'No curve left', text: `There is no value for any $${axis}$ in this range.` })
  if (walls.length) out.push({ tone: 'warn', title: walls.length > 1 ? 'Asymptotes' : 'Asymptote', text: `The curve runs away at ${places(walls)}, because $${walls[0].tex}$ is 0 there.` })
  if (holes.length) out.push({ tone: 'warn', title: 'Hole in the curve', text: `At ${places(holes)} it is zero over zero.` })
  if (good.length && gaps > 2) {
    const x = xs[now.findIndex((y, i) => Number.isNaN(y) && Number.isNaN(now[i + 1] ?? y))] ?? xs[now.findIndex(Number.isNaN)], why = inspect(lab, { ...env, [axis]: x }).issues.find(i => i.kind !== 'zero')
    if (why) out.push({ tone: 'warn', title: 'Part of the curve is missing', text: why.kind === 'log' ? `It only exists where $${why.tex} > 0$.` : why.kind === 'root' ? `It only exists where $${why.tex} \\ge 0$.` : `$${why.tex}$ leaves the domain there.` })
  }
  const size = (ys: number[]) => { const s = ys.filter(Number.isFinite).map(Math.abs).sort((a, b) => a - b); return s[Math.floor((s.length - 1) * 0.95)] ?? 0 }
  const a = size(then), b = size(now), wide = Math.max(...good) - Math.min(...good)
  if (good.length && b === 0 && good.every(y => y === 0)) out.push({ tone: 'warn', title: 'Everything is gone', text: `The result is 0, whatever $${axis}$ is.` })
  else if (good.length > 1 && wide <= 1e-9 * Math.max(b, 1e-300)) out.push({ tone: 'warn', title: 'Flat', text: `$${axis}$ no longer makes a difference.` })
  else if (a > 0 && (b > a * 100 || now.some(y => Math.abs(y) === Infinity) && b > 1e12)) out.push({ tone: 'warn', title: 'Explosive growth', text: `The curve is now about $${numTex(Number((b / a).toPrecision(2)))}$ times as large as at the start.` })
  else if (b > 0 && b < a / 100) out.push({ tone: 'info', title: 'Almost nothing left', text: 'The curve is less than a hundredth of what it was at the start.' })
  const first = evaluate(lab, start)
  if (Number.isFinite(value) && Number.isFinite(first) && value * first < 0) out.push({ tone: 'info', title: 'Sign flip', text: `The result went from ${first > 0 ? 'positive to negative' : 'negative to positive'}.` })
  return out
}

export type Preset = 'zero' | 'extreme' | 'flip'
/** The next value of a variable when it is pushed. Extreme goes further each time, up to a million. */
export const push = (v: number, how: Preset): number => (how === 'zero' ? 0 : how === 'flip' ? (v === 0 ? -1 : -v) : (v < 0 ? -1 : 1) * Math.min(1e6, Math.max(100, Math.abs(v) * 10)))
/** The variable whose zero does the most damage, to begin with. */
export function weakest(lab: Lab, env: Env): string { const others = lab.vars.filter(v => v.id !== lab.axis); return (others.find(v => !Number.isFinite(evaluate(lab, { ...env, [v.id]: 0 }))) ?? others[0] ?? lab.vars[0]).id }

/** The part of the vertical axis worth showing. Poles are cut off, and what is not a curve gets some room. */
export function yRange(ys: number[]): [number, number] {
  const s = ys.filter(y => Number.isFinite(y) && Math.abs(y) < 1e12).sort((a, b) => a - b)
  if (!s.length) return [-1, 1]
  let lo = s[0], hi = s[s.length - 1]
  const a = s[Math.floor(s.length * 0.05)], b = s[Math.floor((s.length - 1) * 0.95)]
  if (b > a && hi - lo > 12 * (b - a)) { lo = Math.max(lo, a - (b - a) * 0.5); hi = Math.min(hi, b + (b - a) * 0.5) }
  const big = Math.max(Math.abs(lo), Math.abs(hi))
  // Rounding alone must not fill the plot with noise.
  if (hi - lo <= big * 1e-9 || hi === lo) { const room = big * 0.5 || 1; return [lo - room, hi + room] }
  const pad = (hi - lo) * 0.07
  return [lo - pad, hi + pad]
}
