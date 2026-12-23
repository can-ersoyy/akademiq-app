/* The microphone: hears one saying, from the push on the button to the end. 16 kHz, one channel, as Whisper wants it. */

/** Thins a sound down to a lower rate, each new value between the two next to it. */
export function downsample(a: Float32Array, from: number, to: number): Float32Array {
  if (to >= from || !a.length) return a
  const k = from / to, n = Math.floor((a.length - 1) / k), out = new Float32Array(n)
  for (let i = 0; i < n; i++) { const at = i * k, i0 = Math.floor(at), f = at - i0, i1 = Math.min(a.length - 1, i0 + 1); out[i] = a[i0] * (1 - f) + a[i1] * f }
  return out
}

export interface Saying { stop(): Promise<Float32Array>; cancel(): void }
/** Records from the microphone until stop. Asking for the microphone is done by the caller, so that it can say why. */
export async function record(): Promise<Saying> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  const Audio = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  let ctx: AudioContext | undefined, at: MediaStreamAudioSourceNode
  try {
    ctx = new Audio({ sampleRate: 16000 }); at = ctx.createMediaStreamSource(stream)
  } catch {
    // Firefox cannot join a microphone to another rate than its own. The sound is thinned down afterwards.
    void ctx?.close().catch(() => {})
    try { ctx = new Audio(); at = ctx.createMediaStreamSource(stream) } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e }
  }
  const chunks: Float32Array[] = []
  // The older way still works everywhere and is enough for one saying.
  const rate = ctx.sampleRate
  const node = ctx.createScriptProcessor?.(4096, 1, 1) ?? (ctx as unknown as { createProcessor?: () => ScriptProcessorNode }).createProcessor?.()!
  node.onaudioprocess = (e: AudioProcessingEvent) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
  at.connect(node); node.connect(ctx.destination)
  const gathered = () => { const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length } return all }
  const close = () => { node.disconnect(); at.disconnect(); stream.getTracks().forEach(t => t.stop()); void ctx.close().catch(() => {}) }
  return {
    stop: async () => { close(); const raw = gathered(); return rate === 16000 ? raw : downsample(raw, rate, 16000) },
    cancel: () => close(),
  }
}
