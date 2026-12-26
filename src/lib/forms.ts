import { whole } from './drawing'

/* Forms that a small model fills in as JSON. The form is enforced while it writes, so its answer can always be read. */
export const text = { type: 'string' }
export const form = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
export const list = (items: object, minItems: number, maxItems: number) => ({ type: 'array', minItems, maxItems, items })
export const oneOf = (values: string[]) => ({ type: 'string', enum: values })
/** Goes into every request for a form that can have formulas. */
export const SLASHES = 'Write formulas in LaTeX between $ signs, with every backslash twice, like $\\\\frac{1}{2}$.'

/** With only one backslash, "\frac" is a page break and "rac" in JSON. */
function slashes(s: string): string {
  return s.replace(/\f/g, '\\f').replace(/[\b]/g, '\\b').replace(/\$[^$]+\$/g, m => m.replace(/\t(?=[a-z])/g, '\\t').replace(/\r(?=[a-z])/g, '\\r').replace(/\n(?=(?:abla|eq|eg|u|i|ot|otin|mid)(?![a-z]))/g, '\\n'))
}
const deep = (v: unknown): unknown => typeof v === 'string' ? slashes(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v
/** Reads a filled in form, also one that broke off. {}: it is none. */
export function parseForm<T>(answer: string): Partial<T> {
  const from = answer.indexOf('{'), body = from < 0 ? '' : whole(answer.slice(from))
  for (const t of [body, body.replace(/\\(?:\\|(?!["\\/bfnrt]|u[0-9a-fA-F]{4}))/g, m => (m === '\\\\' ? m : '\\\\'))]) try { return deep(JSON.parse(t)) as Partial<T> } catch { /* the second try repairs signs that JSON does not know */ }
  return {}
}
export const listOf = <T>(v: T[] | undefined): Partial<T>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [])
export const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').trim()
/** On one line. */
export const flat = (v: unknown) => str(v).replace(/\s+/g, ' ')
