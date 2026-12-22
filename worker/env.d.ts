interface Env {
  ASSETS: Fetcher
  DB: D1Database
  FILES?: R2Bucket
  GEMINI_API_KEY?: string
  OPENROUTER_API_KEY?: string
}
