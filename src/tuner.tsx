import { useEffect, useRef, useState } from 'react'
import { detectPitch, noteFor } from './pitch'

// Guitar tuner page. Listens on the microphone (the phone's own mic, or whatever
// input the desktop has, with a picker when there is more than one) and shows the
// nearest note plus how many cents off it is. Chromatic, so Standard and Drop D
// both just work. Nothing is recorded: samples go analyser -> detectPitch and are
// dropped. The analyser is never connected to the speakers (that would feed back).
const MIC_KEY = 'overdrive-tuner-mic'
const POLL_MS = 60, HOLD_MS = 1500, IN_TUNE_CENTS = 5
// Open strings by MIDI note: Drop D low string, then standard E A D G B E.
const STRINGS = [{ midi: 38, label: 'D', note: 'Drop D' }, { midi: 40, label: 'E' }, { midi: 45, label: 'A' }, { midi: 50, label: 'D' }, { midi: 55, label: 'G' }, { midi: 59, label: 'B' }, { midi: 64, label: 'E' }]

type Reading = ReturnType<typeof noteFor>
type Session = { ctx: AudioContext, stream: MediaStream | null, timer: number, wakeLock: { release: () => Promise<void> } | null }

export function TunerPage() {
  const [on, setOn] = useState(false)
  const [error, setError] = useState('')
  const [reading, setReading] = useState<Reading | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState(() => { try { return localStorage.getItem(MIC_KEY) || '' } catch { return '' } })
  const session = useRef<Session | null>(null)

  const release = () => {
    const s = session.current
    session.current = null
    if (!s) return
    window.clearInterval(s.timer)
    s.stream?.getTracks().forEach((track) => track.stop())
    s.ctx.close().catch(() => {})
    s.wakeLock?.release().catch(() => {})
  }
  const stop = () => { release(); setOn(false); setReading(null) }

  const start = async (id: string) => {
    release()
    setError('')
    if (!navigator.mediaDevices?.getUserMedia) { setError('No microphone access here. The tuner needs https (or localhost).'); return }
    // Created inside the tap so iOS lets it run.
    const s: Session = { ctx: new AudioContext(), stream: null, timer: 0, wakeLock: null }
    session.current = s
    setOn(true)
    try {
      // The voice-call processing (echo cancel, noise suppression, auto gain) mangles
      // a sustained guitar note, so ask for the raw signal.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { ideal: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      if (session.current !== s) { stream.getTracks().forEach((track) => track.stop()); return }
      s.stream = stream
      // Unplugged mid-session (USB mic pulled): say so instead of listening to nothing.
      stream.getAudioTracks()[0].onended = () => { if (session.current === s) { stop(); setError('Microphone disconnected.') } }
      // Both hands are on the guitar, so keep the screen from auto-locking (which would
      // background the page and stop the tuner). Unsupported or denied is a no-op.
      ;(navigator as any).wakeLock?.request('screen').then((lock: Session['wakeLock']) => { if (session.current === s) s.wakeLock = lock; else lock?.release().catch(() => {}) }).catch(() => {})
      s.ctx.resume().catch(() => {})
      const analyser = s.ctx.createAnalyser()
      analyser.fftSize = 4096 // ~85ms at 48k: six periods of a drop-D low string
      // High-pass under the lowest string (drop D is 73 Hz): a DC offset or desk rumble
      // keeps the autocorrelation from ever crossing zero, which blanks the detector.
      s.ctx.createMediaStreamSource(stream).connect(new BiquadFilterNode(s.ctx, { type: 'highpass', frequency: 55 })).connect(analyser)
      const buf = new Float32Array(analyser.fftSize)
      let last: Reading | null = null, lastAt = 0
      s.timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buf)
        const freq = detectPitch(buf, s.ctx.sampleRate)
        const now = performance.now()
        if (freq) {
          const next = noteFor(freq)
          // Ease the needle while it stays on one note; jump when the note changes.
          if (last && last.midi === next.midi) next.cents = last.cents + (next.cents - last.cents) * 0.35
          last = next; lastAt = now
          setReading(next)
        } else if (last && now - lastAt > HOLD_MS) { last = null; setReading(null) }
      }, POLL_MS)
      // Labels are only filled in once permission is granted, so list after opening.
      navigator.mediaDevices.enumerateDevices().then((list) => { if (session.current === s) setDevices(list.filter((d) => d.kind === 'audioinput')) }).catch(() => {})
    } catch (err) {
      if (session.current !== s) return
      stop()
      const name = err instanceof Error ? err.name : ''
      setError(name === 'NotAllowedError' ? 'Microphone permission was denied. Allow it in the browser site settings, then try again.' : name === 'NotFoundError' ? 'No microphone found.' : 'Could not open the microphone.')
    }
  }

  const pickDevice = (id: string) => {
    setDeviceId(id)
    try { localStorage.setItem(MIC_KEY, id) } catch { /* per-device nicety only */ }
    start(id)
  }

  // Let go of the mic when leaving the page or backgrounding the app.
  useEffect(() => {
    const onHide = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); release() }
  }, [])

  // Chrome on Windows also lists 'default' and 'communications' aliases of real mics.
  const mics = devices.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
  const cents = reading ? Math.round(reading.cents) : 0
  const inTune = !!reading && Math.abs(reading.cents) <= IN_TUNE_CENTS
  const state = !reading ? '' : inTune ? 'in-tune' : reading.cents < 0 ? 'flat' : 'sharp'
  const hint = !on ? 'Uses this device\'s microphone. Nothing is recorded.' : !reading ? 'Pluck a string' : inTune ? 'In tune' : reading.cents < 0 ? 'Flat, tune up' : 'Sharp, tune down'

  return <section className="tuner">
    <header className="page-title compact"><h1>Tuner</h1></header>
    <div className={`panel tuner-panel ${state}`}>
      <div className="tuner-note" aria-live="polite">{reading ? <>{reading.name}<sub>{reading.octave}</sub></> : '\u00a0'}</div>
      <div className="tuner-meter" aria-hidden="true"><i className="tuner-zone" /><i className="tuner-needle" style={{ left: `${50 + Math.max(-50, Math.min(50, reading?.cents ?? 0))}%`, opacity: reading ? 1 : 0.25 }} /></div>
      <p className="tuner-hint">{hint}</p>
      <p className="tuner-detail">{reading ? `${cents > 0 ? '+' : ''}${cents} cents · ${reading.freq.toFixed(1)} Hz` : '\u00a0'}</p>
      <div className="tuner-strings">{STRINGS.map((s) => <span key={s.midi} className={reading?.midi === s.midi ? 'on' : ''}>{s.label}{s.note && <small>{s.note}</small>}</span>)}</div>
      <div className="actions tuner-actions">
        <button type="button" aria-pressed={on} onClick={() => on ? stop() : start(deviceId)}>{on ? 'Stop' : 'Start tuner'}</button>
        {mics.length > 1 && <select aria-label="Microphone" value={mics.some((d) => d.deviceId === deviceId) ? deviceId : ''} onChange={(event) => pickDevice(event.target.value)}><option value="">Default microphone</option>{mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}</select>}
      </div>
      {error && <p className="tuner-error" role="alert">{error}</p>}
    </div>
  </section>
}
