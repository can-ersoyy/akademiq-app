interface Env {
  ASSETS: Fetcher
  DB: D1Database
  FILES?: R2Bucket
  /** Cloudflare Workers AI. Missing in local runs and where it is not set up. */
  AI?: Ai
  GEMINI_API_KEY?: string
  OPENROUTER_API_KEY?: string
}
