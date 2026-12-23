import type { Mode } from './prompts'

export const LEVELS = ['minimal', 'low', 'medium', 'high'] as const
export type Level = (typeof LEVELS)[number]
export interface Settings { check: string[]; write: string[]; checksPerDay: number; writesPerDay: number; storageMb: number; courses: number;
  /** Own model lists for single tasks. Tasks without one use `check` or `write`. */
  routes?: Partial<Record<Mode, string[]>>;
  /** How long Gemini thinks for a task. Without it the model decides. */
  thinking?: Partial<Record<Mode, Level>>;
  /** Daily request caps per Gemini model, copied from AI Studio. Gemini itself says nothing about what is left, so the count of this server is held against these. */
gemini?: Record<string, number> }

/** The caps that were learned by themselves: the first time a Gemini model ran out for the day, its answer said the real cap. Kept apart from what the owner set by hand, which always wins. */
export async function learnedCaps(env: Env): Promise<Record<string, number>> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'learned'").first<{ value: string }>()
  try { return row ? JSON.parse(row.value) as Record<string, number> : {} } catch { return {} }
}
export async function learnCap(env: Env, model: string, cap: number): Promise<void> {
  const all = await learnedCaps(env)
  if (all[model] === cap) return
  all[model] = cap
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('learned', ?)").bind(JSON.stringify(all)).run()
}

/** Model names carry their provider, for example "gemini:gemini-3.8-flash" or "workersai:gemma-4-26b-a4b-it". */
export const DEFAULTS: Settings = {
  check: ['gemini:gemini-3.8-flash', 'gemini:gemini-3.6-flash', 'gemini:gemini-3.5-flash-lite', 'openrouter:openrouter/free'],
  write: ['gemini:gemini-3.8-flash', 'gemini:gemini-3.6-flash', 'gemini:gemini-3.5-flash-lite', 'openrouter:openrouter/free'],
  checksPerDay: 40, writesPerDay: 250, storageMb: 200, courses: 2,
}
export async function readSettings(env: Env): Promise<Settings> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai'").first<{ value: string }>()
  return { ...DEFAULTS, ...(row ? (JSON.parse(row.value) as Partial<Settings>) : {}) }
}
