import { PitchTracker, centsBetween } from '../engine/tuner/pitch'
import { seeded } from '../engine/dsp'

const SR = 48000
const cents = (hz, by) => hz * 2 ** (by / 1200)

// A steady tone with the overtones of a plucked string. `stiff` sharpens the overtones a little, as
// real strings do; `noise` adds a hiss at that level; `partials` picks which overtones are present.
function tone(hz, seconds, { stiff = 0, noise = 0, partials = [1, 2, 3, 4, 5, 6], amp = 0.2, sr = SR } = {}) {
  const out = new Float32Array(Math.round(sr * seconds))
  const rand = seeded(11)
  for (let i = 0; i < out.length; i++) {
    let v = 0
    for (const h of partials) v += Math.sin(2 * Math.PI * hz * h * Math.sqrt(1 + stiff * h * h) * (i / sr)) / h
    out[i] = amp * v + (rand() * 2 - 1) * noise
  }
  return out
}

// Runs the tracker in 128-sample blocks, as the audio thread does, and returns its last reading.
function listen(signal, sr = SR) {
  const tracker = new PitchTracker(sr)
  let reading = null
  for (let at = 0; at + 128 <= signal.length; at += 128) {
    const fresh = tracker.process(signal.subarray(at, at + 128))
    if (fresh !== undefined) reading = fresh
  }
  return reading
}

// A plucked note. `partials` lists [harmonic, amplitude, cents off the harmonic]. Options:
// `decay` per partial (per second), `glide` cents sharp at the pluck (settling in 0.15 s),
// `hum` [mains Hz, amplitude] with its overtones, `click` the level of a burst of finger noise.
function note(partials, hz, seconds, { decay = [], glide = 0, hum = null, click = 0, seed = 5 } = {}) {
  const out = new Float32Array(Math.round(SR * seconds))
  const rand = seeded(seed)
  const phase = partials.map(() => 0)
  for (let i = 0; i < out.length; i++) {
    const t = i / SR
    const bend = 2 ** ((glide * Math.exp(-t / 0.15)) / 1200)
    let v = 0
    partials.forEach(([h, amp, off = 0], k) => {
      phase[k] += (2 * Math.PI * hz * h * bend * 2 ** (off / 1200)) / SR
      v += amp * Math.exp(-t * (decay[k] ?? 0)) * Math.sin(phase[k])
    })
    if (hum) v += hum[1] * (Math.sin(2 * Math.PI * hum[0] * t) + 0.9 * Math.sin(2 * Math.PI * 2 * hum[0] * t + 1) + 0.2 * Math.sin(2 * Math.PI * 3 * hum[0] * t + 2))
    if (click && t < 0.012) v += click * (rand() * 2 - 1)
    out[i] = v + (rand() * 2 - 1) * 0.00002
  }
  return out
}

// Every reading, with the time it came.
function readings(signal) {
  const tracker = new PitchTracker(SR)
  const out = []
  for (let at = 0; at + 128 <= signal.length; at += 128) {
    const fresh = tracker.process(signal.subarray(at, at + 128))
    if (fresh !== undefined) out.push({ t: (at + 128) / SR, reading: fresh })
  }
  return out
}

const fineReadings = (signal, after) => readings(signal).filter((r) => r.t > after && r.reading && !r.reading.rough).map((r) => r.reading)

const STRINGS = { 'low B': 30.868, E: 41.203, A: 55, D: 73.416, G: 97.999, 'high C': 130.813 }

describe('PitchTracker', () => {
  it.each(Object.entries(STRINGS))('reads the %s string to within a hundredth of a cent', (name, hz) => {
    for (const off of [0, 0.01, -0.37, 4.2, -18]) {
      const played = cents(hz, off)
      const reading = listen(tone(played, 2))
      expect(Math.abs(centsBetween(reading.hz, played))).toBeLessThan(0.01)
    }
  })

  it.each([44100, 88200, 96000, 176400, 192000])('is as exact on an interface running at %i Hz', (sr) => {
    for (const hz of [STRINGS['low B'], STRINGS.G]) {
      const played = cents(hz, -0.37)
      // A 47 kHz whistle, as some interfaces have: above hearing, and it must not fold down into the bass.
      const signal = tone(played, 1.5, { sr })
      if (sr > 100000) for (let i = 0; i < signal.length; i++) signal[i] += 0.05 * Math.sin((2 * Math.PI * 47000 * i) / sr)
      expect(Math.abs(centsBetween(listen(signal, sr).hz, played))).toBeLessThan(0.01)
    }
  })

  it('tells a hundredth of a cent apart', () => {
    const a = listen(tone(55, 2)).hz
    const b = listen(tone(cents(55, 0.01), 2)).hz
    expect(centsBetween(b, a)).toBeGreaterThan(0.005)
    expect(centsBetween(b, a)).toBeLessThan(0.015)
  })

  it('stays within a twentieth of a cent through hiss 40 dB below the note', () => {
    for (const hz of [41.203, 97.999]) {
      const reading = listen(tone(hz, 2, { noise: 0.002 }))
      expect(Math.abs(centsBetween(reading.hz, hz))).toBeLessThan(0.05)
    }
  })

  it('measures the fundamental, not the sharper overtones of a stiff string', () => {
    const reading = listen(tone(41.203, 2, { stiff: 0.0002 }))
    const fundamental = 41.203 * Math.sqrt(1 + 0.0002)
    expect(Math.abs(centsBetween(reading.hz, fundamental))).toBeLessThan(0.02)
  })

  it('still names the right note when the fundamental is missing', () => {
    // What a small microphone hears of a low E: the overtones, and nothing at 41 Hz.
    const reading = listen(tone(41.203, 2, { partials: [2, 3, 4, 5, 6] }))
    expect(Math.abs(centsBetween(reading.hz, 41.203))).toBeLessThan(0.05)
  })

  it('reads higher instruments too', () => {
    for (const hz of [220, 440, 987.77]) {
      expect(Math.abs(centsBetween(listen(tone(hz, 1.5)).hz, hz))).toBeLessThan(0.01)
    }
  })

  it('gives a usable reading within a quarter of a second', () => {
    const reading = listen(tone(cents(55, 12), 0.25))
    expect(Math.abs(centsBetween(reading.hz, cents(55, 12)))).toBeLessThan(1)
  })

  it('follows the note when it changes', () => {
    const signal = new Float32Array(SR * 3)
    signal.set(tone(55, 1.5))
    signal.set(tone(73.416, 1.5), SR * 1.5)
    expect(Math.abs(centsBetween(listen(signal).hz, 73.416))).toBeLessThan(0.05)
  })

  it('rides through a break in the signal without a wild reading', () => {
    // Half a cycle goes missing at one second, as in a dropout. Every fine reading after the note
    // has settled must still be right; only readings marked rough may stray.
    const clean = tone(55, 2.5)
    const signal = new Float32Array(clean.length)
    signal.set(clean.subarray(0, SR))
    signal.set(clean.subarray(SR + 436), SR)
    const tracker = new PitchTracker(SR)
    const fine = []
    for (let at = 0; at + 128 <= signal.length; at += 128) {
      const fresh = tracker.process(signal.subarray(at, at + 128))
      if (fresh && !fresh.rough && at / SR > 0.5) fine.push(Math.abs(centsBetween(fresh.hz, 55)))
    }
    expect(fine.length).toBeGreaterThan(40)
    expect(Math.max(...fine)).toBeLessThan(0.5)
  })

  // The cases below are taken from recordings of a real bass through an audio interface's
  // instrument input (tools/recorder): mains hum, a low E with hardly any fundamental, overtones
  // that each read a few cents differently, and a string plucked again and again.

  it('holds steady beside mains hum', () => {
    // A G 15 cents flat sits 2.9 Hz from the 100 Hz hum of a 50 Hz supply, and beats against it.
    // Levels as recorded: hum around -68 dB, a note ringing on at -50 dB. As when the tuner is
    // switched on, it hears the room for a moment before the note.
    for (const [hz, hum] of [[cents(97.999, -15), 50.02], [cents(55, 3), 50.02], [cents(55, 3), 59.98], [cents(97.999, -15), 59.98]]) {
      const signal = new Float32Array(SR * 4)
      signal.set(note([], hz, 1, { hum: [hum, 0.0004] }))
      signal.set(note([[1, 0.003], [2, 0.003], [3, 0.0008]], hz, 3, { hum: [hum, 0.0004] }), SR)
      const fine = fineReadings(signal, 2.5)
      const off = fine.map((r) => centsBetween(r.hz, hz))
      expect(Math.max(...off) - Math.min(...off)).toBeLessThan(0.3)
      expect(Math.abs(off.reduce((a, b) => a + b) / off.length)).toBeLessThan(0.15)
    }
  })

  it('reads a low E by its octave when the fundamental is buried, and still calls it E1', () => {
    // Through a pickup the low E's fundamental can be 25 dB under its octave, and too faint to read
    // truly: here it is off by 8 cents. The octave tells the truth.
    const hz = cents(41.203, 2.6)
    const signal = note([[1, 0.012, 8], [2, 0.2], [3, 0.06], [4, 0.04]], hz, 4, { hum: [50.02, 0.01] })
    const all = readings(signal).filter((r) => r.t > 0.3 && r.reading)
    expect(all.every((r) => Math.abs(centsBetween(r.reading.hz, hz)) < 50)).toBe(true)
    const off = fineReadings(signal, 1).map((r) => centsBetween(r.hz, hz))
    expect(Math.max(...off.map(Math.abs))).toBeLessThan(0.3)
  })

  it('stays with one overtone for the whole note', () => {
    // An open A whose octave is louder than its fundamental and reads 4 cents lower. Switching
    // between them in the middle of a note would make the needle jump.
    const hz = cents(55, 2.5)
    const signal = note([[1, 0.07], [2, 0.2, -4], [3, 0.08]], hz, 4, { decay: [0.25, 0.6, 0.6] })
    const off = fineReadings(signal, 0.6).map((r) => centsBetween(r.hz, hz))
    expect(Math.max(...off.map(Math.abs))).toBeLessThan(0.3)
  })

  it('stays on the note while the string is plucked again and again', () => {
    // Checking a string: a pluck every second, each with a click of finger noise.
    const hz = cents(55, 3)
    const signal = new Float32Array(SR * 6)
    for (let p = 0; p < 5; p++) {
      const one = note([[1, 0.2], [2, 0.15], [3, 0.05]], hz, 6 - p, { decay: [0.6, 0.9, 1.2], glide: 3, click: 0.4, seed: p + 3 })
      signal.set(one.subarray(0, Math.min(one.length, SR * (p < 4 ? 1 : 2))), SR * p)
    }
    const after = readings(signal).filter((r) => r.t > 0.4)
    expect(after.filter((r) => r.reading === null)).toHaveLength(0) // never reported as silence
    const named = after.filter((r) => r.reading && Math.abs(centsBetween(r.reading.hz, hz)) > 50)
    expect(named).toHaveLength(0) // never another note
    const fine = after.filter((r) => r.reading && !r.reading.rough && r.t % 1 > 0.5).map((r) => Math.abs(centsBetween(r.reading.hz, hz)))
    expect(fine.length).toBeGreaterThan(40)
    expect(Math.max(...fine)).toBeLessThan(0.6)
  })

  it('reports silence as silence', () => {
    expect(listen(new Float32Array(SR))).toBeNull()
    expect(listen(tone(55, 1, { amp: 0.0005 }))).toBeNull()
  })
})
