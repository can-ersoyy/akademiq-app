import { CreateMLCEngine, type MLCEngine } from '@mlc-ai/web-llm'

// Runs a small language model on the graphics chip of this device. Only this file knows the library.
let engine: MLCEngine | null = null
const say = (m: object) => (self as unknown as Worker).postMessage(m)
self.onmessage = async (e: MessageEvent<{ load?: string; ask?: number; system?: string; user?: string }>) => {
  const m = e.data
  try {
    if (m.load) { engine = await CreateMLCEngine(m.load, { initProgressCallback: p => say({ progress: p.progress, text: p.text }) }); say({ ready: true }) }
    if (m.ask !== undefined && engine) {
      await engine.resetChat()
      const r = await engine.chat.completions.create({ messages: [{ role: 'system', content: m.system! }, { role: 'user', content: m.user! }], temperature: 0.3, max_tokens: 400, extra_body: { enable_thinking: false } })
      say({ ask: m.ask, answer: r.choices[0]?.message.content ?? '' })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message : String(x) }) }
}
