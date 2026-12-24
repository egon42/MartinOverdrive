// Self-check for src/pitch.ts: node scripts/check-pitch.mjs
// (needs a node that strips TypeScript types on import, 22.18+ / 23.6+).
import assert from 'node:assert/strict'
import { detectPitch, noteFor } from '../src/pitch.ts'

// Guitar-ish tone: weak fundamental under louder harmonics, the case that
// fools naive detectors into reading an octave off.
const tone = (hz, sampleRate, n = 4096) => Float32Array.from({ length: n }, (_, i) => {
  const t = 2 * Math.PI * hz * i / sampleRate
  return 0.1 * Math.sin(t) + 0.3 * Math.sin(2 * t + 1) + 0.2 * Math.sin(3 * t + 2) + 0.1 * Math.sin(5 * t)
})

const strings = { D2: 73.42, E2: 82.41, A2: 110, D3: 146.83, G3: 196, B3: 246.94, E4: 329.63 }
for (const sampleRate of [44100, 48000]) {
  for (const [label, hz] of Object.entries(strings)) {
    for (const offset of [-20, 0, 15]) {
      const played = hz * 2 ** (offset / 1200)
      const got = detectPitch(tone(played, sampleRate), sampleRate)
      assert.ok(got, `${label} @${sampleRate}: no pitch`)
      const note = noteFor(got)
      assert.equal(`${note.name}${note.octave}`, label, `${label} @${sampleRate}: read as ${note.name}${note.octave}`)
      assert.ok(Math.abs(note.cents - offset) < 1.5, `${label} ${offset}c @${sampleRate}: read ${note.cents.toFixed(2)}c`)
    }
  }
}
assert.equal(detectPitch(new Float32Array(4096), 48000), null, 'silence')
assert.equal(detectPitch(Float32Array.from({ length: 4096 }, () => Math.random() - 0.5), 48000), null, 'noise')
// Quiet raw-mic level (no auto gain) must still read; a NaN sample must not hang.
const quiet = tone(82.41, 48000).map((v) => v * 0.02)
assert.equal(noteFor(detectPitch(quiet, 48000)).midi, 40, 'quiet low E')
assert.equal(detectPitch(new Float32Array(4096).fill(NaN), 48000), null, 'NaN')
console.log('pitch check ok')
