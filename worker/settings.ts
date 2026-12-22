export interface Settings { check: string[]; write: string[]; checksPerDay: number; writesPerDay: number; storageMb: number; courses: number }

/** Model names carry their provider, for example "gemini:gemini-3.8-flash". */
export const DEFAULTS: Settings = {
  check: ['gemini:gemini-3.8-flash', 'gemini:gemini-3.6-flash', 'gemini:gemini-3.5-flash-lite', 'openrouter:openrouter/free'],
  write: ['gemini:gemini-3.8-flash', 'gemini:gemini-3.6-flash', 'gemini:gemini-3.5-flash-lite', 'openrouter:openrouter/free'],
  checksPerDay: 40, writesPerDay: 250, storageMb: 200, courses: 2,
}
export async function readSettings(env: Env): Promise<Settings> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai'").first<{ value: string }>()
  return { ...DEFAULTS, ...(row ? (JSON.parse(row.value) as Partial<Settings>) : {}) }
}
