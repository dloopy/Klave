// Measures the pitch of a single sustained note, finely enough for a strobe tuner.
//
// Two stages. A coarse one finds roughly which note is sounding, by looking for the lag at which the
// waveform best matches itself. A fine one then compares the note against a steady reference at that
// frequency and watches how the phase between the two drifts: the drift per second is the difference
// in hertz. That is what a strobe tuner shows, done in arithmetic. Because phase can be read far more
// finely than a peak can be located, a held note is resolved to a few thousandths of a cent.
import { biquad, createFilter } from '../dsp'

// Everything below is counted in samples at about this rate. An interface running at 96 or 192 kHz is
// thinned out to it first: a bass has nothing up there, and the audio thread has better things to do.
const WORKING_HZ = 48000
const THIN_CUTOFF_HZ = 8000
const WINDOW = 8192          // samples compared against the reference: about 170 ms at 48 kHz
const HOP = 1024             // a new reading this often: about 47 a second
const COARSE_SEC = 0.15      // how much signal the coarse stage looks at
const MIN_HZ = 27            // just under the low B of a five-string
const MAX_HZ = 1300
const CLARITY_MIN = 0.55     // how well the waveform must repeat to count as a note
const LEVEL_MIN = 0.0015     // quieter than this is treated as silence
const RECENTRE = 0.012       // the reference follows the note when it moves further than this (about 20 cents)
// How many readings are averaged, from the shortest stretch (about 170 ms) to the longest (1.2 s).
// A longer stretch is only trusted while it agrees with the one before it: see `_fine`.
const SPANS = [8, 16, 32, 56]
const AGREE_CENTS = 0.5      // spans further apart than this mean the pitch is still moving
const SURPRISE = 0.012        // radians: a reading this far from where the last few pointed is a break
const FLUSH = WINDOW / HOP + 1 // readings it takes for a break to pass out of the window
// Mains hum. A 50 Hz supply hums at 50, 100, 150 Hz and up, a 60 Hz one at 60, 120 and up, and an
// interface's instrument input picks it up. Beside a note a few hertz away (a slightly flat G and the
// 100 Hz hum) it beats, and the reading sways with it, so narrow notches take it out before anything
// is measured. A notch rings briefly when a note starts, though, so they only go in once hum has
// been heard, and it is listened for while no note sounds (before the first pluck, between notes):
// with a note sounding, the note's own leakage into those bands looks just like hum.
const HUM_FAMILIES = [50, 60]
const HUM_HARMONICS = 4
const HUM_WIDTH = 3          // Hz: room for the supply to wander; the ring dies within a tenth of a second
const HUM_MIN = 2e-5         // RMS in the notches' bands (about -94 dB) below which there is no hum to speak of
const HUM_OVER = 4           // …and the family that hums carries this much more energy there than the other
const HUM_QUIET = 20         // readings with no note (≈ 0.45 s) before the bands are trusted to hold only hum
// Which overtone to follow. Through a pickup the low E's fundamental can lie 25 dB under its octave,
// too faint to read truly, while on the other strings the fundamental is strong. Each overtone of a
// real string reads a few cents differently, so a note keeps the one it starts with.
const PREFER_OCTAVE = 0.18   // a fundamental more than 15 dB under its octave is read by the octave
const SETTLE_HOPS = 20       // the choice can change during a note's first moment (≈ 0.45 s), then holds…
const TO_OCTAVE = 0.03       // …unless the fundamental fades to 30 dB under its octave
const GAP_HOPS = 12          // readings a pluck's click may blur before it counts as silence (≈ 0.25 s)

const TWO_PI = Math.PI * 2
export const centsBetween = (hz, reference) => 1200 * Math.log2(hz / reference)

export class PitchTracker {
  constructor(inputRate) {
    this.keep = Math.max(1, Math.round(inputRate / WORKING_HZ)) // one sample in this many
    this.skipped = 0
    this.thin = [0.54, 1.31].map((q) => createFilter(biquad('lowpass', THIN_CUTOFF_HZ, q, inputRate)))
    const sampleRate = inputRate / this.keep
    this.sr = sampleRate
    this.ring = new Float32Array(WINDOW)
    this.write = 0
    this.count = 0 // samples seen in total
    this.hum = HUM_FAMILIES.map((base) => ({
      notches: Array.from({ length: HUM_HARMONICS }, (_, k) => createFilter(biquad('notch', base * (k + 1), (base * (k + 1)) / HUM_WIDTH, sampleRate))),
      energy: 0,        // of what the notches take out, smoothed over a fifth of a second
    }))
    this.humOn = -1     // which family is being taken out, once one has been heard
    this.humSmooth = 1 / (0.2 * sampleRate)
    this.hann = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((TWO_PI * i) / (WINDOW - 1)))

    // The coarse stage works on a low-passed copy at about 6 kHz: plenty for a bass, and eight times cheaper.
    this.step = Math.max(1, Math.round(sampleRate / 6000))
    this.lowSr = sampleRate / this.step
    const cutoff = this.lowSr * 0.4
    this.antiAlias = [createFilter(biquad('lowpass', cutoff, 0.54, sampleRate)), createFilter(biquad('lowpass', cutoff, 1.31, sampleRate))]
    this.low = new Float32Array(Math.round(COARSE_SEC * this.lowSr))
    this.lowWrite = 0
    this.lowFilled = 0
    this.x = new Float32Array(this.low.length) // working space for the coarse stage
    this.nsdf = new Float32Array(Math.ceil(this.lowSr / MIN_HZ) + 2)

    this.centre = 0     // the reference frequency the note is being compared against
    this.misses = 0     // hops in a row the coarse stage disagreed with the reference
    this.candidate = 0  // …and where it heard the note instead
    this.history = []   // { t, phase, weight } for each hop since the reference last moved
    this.flush = 0      // readings still to wait before the window is clear of a break
    this.partial = 1    // which overtone of the note is being read: 1 the fundamental, 2 its octave
    this.age = 0        // readings since the reference last moved
    this.gap = 0        // readings in a row with no note in them
    this.reading = null
  }

  // Feed audio. Returns the latest reading whenever a new one is ready, otherwise undefined.
  // A reading is null for silence, or { hz, level, clarity, heldSec, rough }. `rough` marks a reading
  // from the coarse stage alone, good to a few cents, given while the fine stage finds its feet.
  process(block) {
    let fresh
    for (let i = 0; i < block.length; i++) {
      let raw = block[i]
      if (this.keep > 1) {
        for (const f of this.thin) raw = f(raw)
        this.skipped = (this.skipped + 1) % this.keep
        if (this.skipped !== 0) continue
      }
      let x = raw
      for (let f = 0; f < this.hum.length; f++) {
        const family = this.hum[f]
        let y = raw
        for (const notch of family.notches) y = notch(y)
        family.energy += ((raw - y) ** 2 - family.energy) * this.humSmooth
        if (f === this.humOn) x = y
      }
      this.ring[this.write] = x
      this.write = (this.write + 1) % WINDOW
      let lp = x
      for (const f of this.antiAlias) lp = f(lp)
      if (this.count % this.step === 0) {
        this.low[this.lowWrite] = lp
        this.lowWrite = (this.lowWrite + 1) % this.low.length
        this.lowFilled = Math.min(this.low.length, this.lowFilled + 1)
      }
      this.count += 1
      if (this.count % HOP === 0 && this.count >= WINDOW) fresh = this._measure()
    }
    return fresh
  }

  // While nothing is played: once one family of hum stands clear of the other, take it out from then on.
  _listenForHum() {
    if (this.humOn >= 0 || this.gap < HUM_QUIET) return
    const [fifty, sixty] = this.hum.map((family) => family.energy)
    if (fifty > HUM_MIN ** 2 && fifty > sixty * HUM_OVER) this.humOn = 0
    else if (sixty > HUM_MIN ** 2 && sixty > fifty * HUM_OVER) this.humOn = 1
  }

  _silence() {
    this.centre = 0
    this.history = []
    this.partial = 1
    this.reading = null
    return null
  }

  _measure() {
    const coarse = this._coarse()
    if (!coarse) {
      // The click of a pluck or a scrape can blur a reading or two; only a longer gap is silence.
      // Until then nothing new is reported, and the screen keeps what it has.
      this.gap += 1
      this._listenForHum()
      return this.gap > GAP_HOPS || !this.centre ? this._silence() : undefined
    }
    this.gap = 0

    // The coarse stage often lands an octave above the note it is following. That is the same note.
    const hz = this.centre && Math.abs(coarse.hz / (2 * this.centre) - 1) <= RECENTRE ? coarse.hz / 2 : coarse.hz

    // Move the reference when the note has clearly gone somewhere else: a new note, or a big bend.
    // Between two notes the coarse stage can hear anything for a moment, so the new note must be
    // heard twice running before the reference moves to it.
    if (!this.centre || Math.abs(hz / this.centre - 1) > RECENTRE) {
      const again = this.candidate && Math.abs(hz / this.candidate - 1) <= RECENTRE
      this.misses = again ? this.misses + 1 : 1
      this.candidate = hz
      if (!this.centre || this.misses >= 2) this._recentre(hz)
    } else {
      this.misses = 0
      this.candidate = 0
    }

    // Read the fundamental, or the octave when the fundamental is too faint to trust. The choice is
    // made while the pluck settles, then kept: the two can read a few cents apart, and the needle
    // must not jump between them. Only a fundamental that fades right away hands over.
    const one = this._compare(this.centre)
    const two = this._compare(this.centre * 2)
    this.age += 1
    let partial = this.partial
    if (this.age <= SETTLE_HOPS) partial = one.magnitude >= two.magnitude * PREFER_OCTAVE ? 1 : 2
    else if (partial === 1 && one.magnitude < two.magnitude * TO_OCTAVE) partial = 2
    if (partial !== this.partial) this.history = []
    this.partial = partial
    const z = partial === 1 ? one : two

    const t = this.count / this.sr
    const last = this.history[this.history.length - 1]
    let phase = z.phase
    const rough = () => {
      this.reading = { hz, level: coarse.level, clarity: coarse.clarity, heldSec: 0, rough: true }
      return this.reading
    }
    // After a break, wait until it has passed out of the window before trusting the phase again.
    if (this.flush > 0) {
      this.flush -= 1
      return rough()
    }
    if (last) {
      // Keep the phase continuous from one reading to the next.
      phase += TWO_PI * Math.round((last.phase - phase) / TWO_PI)
      // A held note's phase drifts evenly, so the last few readings say where this one should fall.
      // If it falls somewhere else, the signal has broken (a dropout, a glitch, the string plucked
      // again), and nothing before the break says anything about what comes after it.
      if (this.history.length >= 4) {
        const recent = this.history.slice(-SPANS[0])
        const miss = Math.abs(phase - predict(recent, t))
        if (miss > Math.max(SURPRISE, 8 * scatterOf(recent))) {
          this.history = []
          this.flush = FLUSH
          return rough()
        }
      }
    }
    this.history.push({ t, phase, weight: z.magnitude })
    if (this.history.length > SPANS[SPANS.length - 1]) this.history.shift()

    if (this.history.length < 3) return rough()
    const fine = this._fine(partial)
    // The two stages must tell the same story. If they do not, start afresh.
    if (Math.abs(centsBetween(fine.hz, hz)) > coarse.tolerance) {
      this.history = []
      return rough()
    }
    this.reading = { hz: fine.hz, level: coarse.level, clarity: coarse.clarity, heldSec: fine.heldSec, rough: false }
    return this.reading
  }

  // A new note.
  _recentre(hz) {
    this.centre = hz
    this.history = []
    this.misses = 0
    this.candidate = 0
    this.age = 0
  }

  // The frequency from the drift of the phase. A plucked string starts sharp and settles, so the
  // pitch is read over the longest recent stretch during which it has not moved: start from the
  // last few readings and keep doubling the stretch for as long as the answer stays the same.
  // A held note ends up averaged over more than a second; a moving one over a sixth of that.
  _fine(partial) {
    const toHz = (points) => this.centre + slopeOf(points) / TWO_PI / partial
    let span = Math.min(SPANS[0], this.history.length)
    let hz = toHz(this.history.slice(-span))
    for (const longer of SPANS.slice(1)) {
      if (this.history.length < longer) break
      const candidate = toHz(this.history.slice(-longer))
      if (Math.abs(centsBetween(candidate, hz)) > AGREE_CENTS) break
      hz = candidate
      span = longer
    }
    return { hz, heldSec: this.history[this.history.length - 1].t - this.history[this.history.length - span].t }
  }

  // Roughly what note is sounding: the lag at which the signal best lines up with itself
  // (the normalised square difference function of McLeod and Wyvill).
  _coarse() {
    const n = this.lowFilled
    if (n < this.low.length) return null
    const { x, nsdf } = this
    let energy = 0
    for (let i = 0; i < n; i++) {
      x[i] = this.low[(this.lowWrite + i) % n]
      energy += x[i] * x[i]
    }
    const level = Math.sqrt(energy / n)
    if (level < LEVEL_MIN) return null

    const minLag = Math.max(2, Math.floor(this.lowSr / MAX_HZ))
    const maxLag = Math.min(n - 2, Math.ceil(this.lowSr / MIN_HZ))
    for (let lag = 0; lag <= maxLag + 1; lag++) {
      let cross = 0
      let power = 0
      for (let i = 0; i + lag < n; i++) {
        cross += x[i] * x[i + lag]
        power += x[i] * x[i] + x[i + lag] * x[i + lag]
      }
      nsdf[lag] = power > 0 ? (2 * cross) / power : 0
    }
    // The first tall peak after the function first dips below zero is the period; later peaks are
    // its multiples, which would read an octave or more too low.
    let lag = minLag
    while (lag < maxLag && nsdf[lag] > 0) lag += 1
    let best = 0
    const peaks = []
    for (; lag < maxLag; lag++) {
      if (nsdf[lag] > nsdf[lag - 1] && nsdf[lag] >= nsdf[lag + 1] && nsdf[lag] > 0) {
        peaks.push(lag)
        best = Math.max(best, nsdf[lag])
      }
    }
    if (best < CLARITY_MIN) return null
    const period = peaks.find((p) => nsdf[p] >= best * 0.9)
    // Fit a parabola through the peak and its neighbours to place it between samples.
    const a = nsdf[period - 1]
    const b = nsdf[period]
    const c = nsdf[period + 1]
    const shift = a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0
    // How far the coarse reading can be trusted, in cents: it places the period to about a seventh
    // of a sample, which is a larger share of a short period than of a long one.
    const tolerance = Math.max(12, (1731 * 0.15) / period)
    return { hz: this.lowSr / (period + shift), level, clarity: best, tolerance }
  }

  // Compare the last WINDOW samples against a reference tone at `hz`: how strongly that frequency is
  // present, and the phase of the signal relative to the reference.
  _compare(hz) {
    if (hz > this.sr * 0.45) return { magnitude: 0, phase: 0 }
    const start = this.count - WINDOW // index of the oldest sample, counted from the very first
    const w = (TWO_PI * hz) / this.sr
    // The reference is tied to the sample count, not to this window, so its phase carries on
    // unbroken from one reading to the next. Only its fractional turn is kept, to stay exact.
    const turns = (hz * start) / this.sr
    let cos = Math.cos(TWO_PI * (turns - Math.floor(turns)))
    let sin = Math.sin(TWO_PI * (turns - Math.floor(turns)))
    const stepCos = Math.cos(w)
    const stepSin = Math.sin(w)
    let re = 0
    let im = 0
    for (let k = 0; k < WINDOW; k++) {
      const v = this.ring[(this.write + k) % WINDOW] * this.hann[k]
      re += v * cos
      im -= v * sin
      const next = cos * stepCos - sin * stepSin
      sin = sin * stepCos + cos * stepSin
      cos = next
    }
    return { magnitude: Math.hypot(re, im) / (WINDOW / 2), phase: Math.atan2(im, re) }
  }
}

// The slope of phase against time through a run of readings, weighting the stronger ones.
function slopeOf(points) {
  let sw = 0
  let st = 0
  let sp = 0
  for (const { t, phase, weight } of points) {
    sw += weight
    st += weight * t
    sp += weight * phase
  }
  const mt = st / sw
  const mp = sp / sw
  let num = 0
  let den = 0
  for (const { t, phase, weight } of points) {
    num += weight * (t - mt) * (phase - mp)
    den += weight * (t - mt) ** 2
  }
  return den > 0 ? num / den : 0
}

// The weighted mean time and phase of a run of readings.
function centreOf(points) {
  let sw = 0
  let st = 0
  let sp = 0
  for (const { t, phase, weight } of points) { sw += weight; st += weight * t; sp += weight * phase }
  return { t: st / sw, phase: sp / sw }
}

// Where the straight line through a run of readings puts the phase at time `t`.
function predict(points, t) {
  const mid = centreOf(points)
  return mid.phase + slopeOf(points) * (t - mid.t)
}

// How far a run of readings strays from the straight line through them, in radians (root mean square).
function scatterOf(points) {
  const mid = centreOf(points)
  const slope = slopeOf(points)
  let sum = 0
  for (const { t, phase } of points) sum += (phase - mid.phase - slope * (t - mid.t)) ** 2
  return Math.sqrt(sum / points.length)
}
