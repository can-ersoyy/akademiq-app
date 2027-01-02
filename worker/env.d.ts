interface Env {
  ASSETS: Fetcher
  DB: D1Database
  FILES?: R2Bucket
  /** Cloudflare Workers AI. Missing in local runs and where it is not set up. */
  AI?: Ai
  /** A browser that opens pages which are empty without their scripts. */
  BROWSER?: BrowserRun
  GEMINI_API_KEY?: string
  OPENROUTER_API_KEY?: string
  /** Brave Web Search. Without it, the web search asks DuckDuckGo. */
  BRAVE_API_KEY?: string
  /** Never set on the server. They only carry the key of a person through one request. */
  OPENAI_API_KEY?: string
  ANTHROPIC_API_KEY?: string
}
