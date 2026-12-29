import { useEffect, useRef, useState } from 'react'
import { Icon } from './kit'
import './media.css'

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
const VOL_KEY = 'akademiq-media-volume'
const posKey = (id: string) => `akademiq-media-pos:${id}`

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

export function MediaPlayer({
  src,
  kind,
  title,
  persistKey,
  onError,
}: {
  src: string
  kind: 'video' | 'audio'
  title: string
  /** Typically file.sha so playback position is remembered across reloads. */
  persistKey?: string
  onError?: () => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const hideTimer = useRef<number | null>(null)
  const restored = useRef(false)

  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [volume, setVolume] = useState(() => {
    try { const v = Number(localStorage.getItem(VOL_KEY)); return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1 } catch { return 1 }
  })
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [fullscreen, setFullscreen] = useState(false)
  const [showControls, setShowControls] = useState(true)

  const canPip = kind === 'video' && typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled

  useEffect(() => {
    const el = mediaRef.current
    if (!el) return
    el.volume = volume
    el.muted = muted
  }, [volume, muted])

  useEffect(() => {
    const el = mediaRef.current
    if (el) el.playbackRate = speed
  }, [speed])

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrapRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => { document.removeEventListener('fullscreenchange', onFs); if (hideTimer.current) clearTimeout(hideTimer.current) }
  }, [])

  const bumpControls = () => {
    setShowControls(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    if (kind === 'video' && playing) hideTimer.current = window.setTimeout(() => setShowControls(false), 2600)
  }

  useEffect(() => {
    if (kind === 'video' && playing) bumpControls()
    else { setShowControls(true); if (hideTimer.current) clearTimeout(hideTimer.current) }
  }, [playing, kind])

  const savePos = (t: number, d: number) => {
    if (!persistKey || !Number.isFinite(t) || d <= 0) return
    try {
      if (t > 2 && t < d - 3) localStorage.setItem(posKey(persistKey), String(Math.floor(t)))
      else if (t >= d - 3) localStorage.removeItem(posKey(persistKey))
    } catch { /* ignore quota / private mode */ }
  }

  const togglePlay = () => {
    const el = mediaRef.current
    if (!el) return
    if (el.paused) void el.play().catch(() => {})
    else el.pause()
  }

  const skip = (delta: number) => {
    const el = mediaRef.current
    if (!el) return
    const next = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta))
    el.currentTime = next
    setTime(next)
    bumpControls()
  }

  const seek = (v: number) => {
    const el = mediaRef.current
    if (!el) return
    el.currentTime = v
    setTime(v)
  }

  const changeVolume = (v: number) => {
    setVolume(v)
    if (v > 0 && muted) setMuted(false)
    try { localStorage.setItem(VOL_KEY, String(v)) } catch { /* ignore */ }
  }

  const toggleFullscreen = async () => {
    const wrap = wrapRef.current
    if (!wrap) return
    try {
      if (document.fullscreenElement === wrap) await document.exitFullscreen()
      else await wrap.requestFullscreen()
    } catch { /* fullscreen blocked */ }
  }

  const togglePip = async () => {
    const el = mediaRef.current as HTMLVideoElement | null
    if (!el || !canPip) return
    try {
      if (document.pictureInPictureElement === el) await document.exitPictureInPicture()
      else await el.requestPictureInPicture()
    } catch { /* pip blocked */ }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    if (e.key === ' ' || e.key.toLowerCase() === 'k') { e.preventDefault(); togglePlay() }
    else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') { e.preventDefault(); skip(-10) }
    else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') { e.preventDefault(); skip(10) }
    else if (e.key.toLowerCase() === 'm') { e.preventDefault(); setMuted(m => !m) }
    else if (e.key.toLowerCase() === 'f' && kind === 'video') { e.preventDefault(); void toggleFullscreen() }
    else if (e.key === '>') { const i = SPEEDS.indexOf(speed); if (i < SPEEDS.length - 1) setSpeed(SPEEDS[i + 1]) }
    else if (e.key === '<') { const i = SPEEDS.indexOf(speed); if (i > 0) setSpeed(SPEEDS[i - 1]) }
  }

  const pct = duration > 0 ? Math.min(100, (time / duration) * 100) : 0
  const bufPct = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0
  const common = {
    ref: mediaRef,
    src,
    preload: 'metadata' as const,
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const el = e.currentTarget
      setDuration(el.duration || 0)
      el.playbackRate = speed
      if (persistKey && !restored.current) {
        restored.current = true
        try {
          const saved = Number(localStorage.getItem(posKey(persistKey)))
          if (Number.isFinite(saved) && saved > 2 && saved < (el.duration || 0) - 3) {
            el.currentTime = saved
            setTime(saved)
          }
        } catch { /* ignore */ }
      }
    },
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const el = e.currentTarget
      setTime(el.currentTime)
      if (el.buffered.length > 0) setBuffered(el.buffered.end(el.buffered.length - 1))
      savePos(el.currentTime, el.duration)
    },
    onProgress: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const el = e.currentTarget
      if (el.buffered.length > 0) setBuffered(el.buffered.end(el.buffered.length - 1))
    },
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => { setPlaying(false); if (persistKey) try { localStorage.removeItem(posKey(persistKey)) } catch { /* ignore */ } },
    onError: () => onError?.(),
  }

  return <div
    ref={wrapRef}
    className={`media-player ${kind}${showControls || !playing || kind === 'audio' ? ' controls-on' : ''}${fullscreen ? ' is-fs' : ''}`}
    tabIndex={0}
    role="region"
    aria-label={title}
    onKeyDown={onKeyDown}
    onMouseMove={bumpControls}
    onTouchStart={bumpControls}
  >
    {kind === 'video' ? (
      <video {...common} playsInline onClick={togglePlay} onDoubleClick={() => void toggleFullscreen()} />
    ) : (
      <>
        <audio {...common} />
        <div className="media-audio-head">
          <span className="media-audio-badge"><Icon name="book" size={20} /></span>
          <span className="media-audio-title">{title}</span>
        </div>
      </>
    )}

    <div className="media-controls">
      <div className="media-seek">
        <div className="media-track" aria-hidden>
          <div className="media-buf" style={{ width: `${bufPct}%` }} />
          <div className="media-fill" style={{ width: `${pct}%` }} />
        </div>
        <input
          type="range"
          aria-label="Seek"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(time, duration || 0)}
          onChange={e => seek(Number(e.target.value))}
        />
      </div>

      <div className="media-bar">
        <button type="button" className="media-btn primary" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay}>
          {playing ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 5.5v13l11-6.5z" /></svg>
          )}
        </button>

        <button type="button" className="media-btn" aria-label="Back 10 seconds" title="Back 10s (J)" onClick={() => skip(-10)}>
          −10s
        </button>
        <button type="button" className="media-btn" aria-label="Forward 10 seconds" title="Forward 10s (L)" onClick={() => skip(10)}>
          +10s
        </button>

        <span className="media-time">{formatTime(time)} / {formatTime(duration)}</span>
        <span className="media-grow" />

        <div className="media-vol">
          <button type="button" className="media-btn" aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'} title="Mute (M)" onClick={() => setMuted(m => !m)}>
            {muted || volume === 0 ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M11 5L6 9H2v6h4l5 4V5z" /><line x1="22" y1="9" x2="16" y2="15" /><line x1="16" y1="9" x2="22" y2="15" /></svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6" /></svg>
            )}
          </button>
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={e => changeVolume(Number(e.target.value))}
          />
        </div>

        <select className="media-speed" aria-label="Playback speed" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
          {SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}
        </select>

        {canPip && (
          <button type="button" className="media-btn" aria-label="Picture in picture" title="Picture in picture" onClick={() => void togglePip()}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="2" y="4" width="20" height="16" rx="2" /><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor" /></svg>
          </button>
        )}

        {kind === 'video' && (
          <button type="button" className="media-btn" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} title="Fullscreen (F)" onClick={() => void toggleFullscreen()}>
            {fullscreen ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 3v6H3" /><path d="M15 3v6h6" /><path d="M9 21v-6H3" /><path d="M15 21v-6h6" /></svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 3h6v6" /><path d="M9 21H3v-6" /><path d="M21 3l-7 7" /><path d="M3 21l7-7" /></svg>
            )}
          </button>
        )}
      </div>
    </div>
  </div>
}
