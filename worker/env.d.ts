interface Env {
  ASSETS: Fetcher
  DB: D1Database
  FILES?: R2Bucket
  GEMINI_API_KEY?: string
  OPENROUTER_API_KEY?: string
  GEMINI_MODELS: string
  OPENROUTER_MODELS: string
  AI_DAILY_LIMIT: string
}
