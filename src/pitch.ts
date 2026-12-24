// Pitch detection for the tuner page. Pure functions, no DOM, so
// scripts/check-pitch.mjs can run them under plain node.

// Reference pitch. Change here if the band ever tunes to something other than A440.
export const A4 = 440
// Below this RMS the buffer is treated as silence, below this clarity as noise.
// The gate is low on purpose: the tuner asks for the raw mic (no auto gain), so a
// ringing string a foot from a phone is very quiet. Clarity does the noise rejection.
// Raise RMS_GATE if room noise makes the needle twitch.
const RMS_GATE = 0.002, CLARITY = 0.8
const MIN_HZ = 60

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// McLeod pitch method: normalized square difference function, then the first
// peak that is nearly as tall as the tallest one. Taking the first tall peak
// (not the tallest) is what keeps a low E from reading an octave down.
// ponytail: plain O(samples * lags) loop, about 3M multiply-adds per frame.
// Switch to an FFT autocorrelation if it ever stutters on a phone.
export function detectPitch(buf: Float32Array, sampleRate: number): number | null {
  const n = buf.length
  let power = 0
  for (let i = 0; i < n; i++) power += buf[i] * buf[i]
  // Written as a negated >= so a NaN sample bails out here instead of looping below.
  if (!(Math.sqrt(power / n) >= RMS_GATE)) return null

  const maxLag = Math.min(Math.ceil(sampleRate / MIN_HZ), n >> 1)
  const nsdf = new Float32Array(maxLag + 1)
  for (let lag = 0; lag <= maxLag; lag++) {
    let acf = 0, energy = 0
    for (let i = 0; i < n - lag; i++) {
      const a = buf[i], b = buf[i + lag]
      acf += a * b
      energy += a * a + b * b
    }
    nsdf[lag] = energy ? 2 * acf / energy : 0
  }

  // One candidate per positive lobe, skipping the lobe around lag 0.
  const peaks: number[] = []
  let lag = 0
  while (lag <= maxLag && nsdf[lag] > 0) lag++
  while (lag <= maxLag) {
    while (lag <= maxLag && nsdf[lag] <= 0) lag++
    let peak = lag
    while (lag <= maxLag && nsdf[lag] > 0) { if (nsdf[lag] > nsdf[peak]) peak = lag; lag++ }
    // A peak on the last lag is a lobe cut off by the range, not a real period.
    if (peak < maxLag) peaks.push(peak)
  }
  let tallest = 0
  for (const p of peaks) tallest = Math.max(tallest, nsdf[p])
  if (tallest < CLARITY) return null
  const peak = peaks.find((p) => nsdf[p] >= 0.9 * tallest)!

  // Parabolic interpolation between lags for sub-sample precision.
  const a = nsdf[peak - 1], b = nsdf[peak], c = nsdf[peak + 1]
  const denom = a - 2 * b + c
  return sampleRate / (peak + (denom ? 0.5 * (a - c) / denom : 0))
}

// Nearest equal-tempered note and how far off it is (cents, negative = flat).
export function noteFor(freq: number) {
  const exact = 69 + 12 * Math.log2(freq / A4)
  const midi = Math.round(exact)
  return { midi, name: NAMES[((midi % 12) + 12) % 12], octave: Math.floor(midi / 12) - 1, cents: (exact - midi) * 100, freq }
}
