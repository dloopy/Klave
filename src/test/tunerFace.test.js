import { createTunerFace } from '../components/scenes/tunerFace'

// Readings as the tracker sends them, about 47 a second, and what the screen makes of them.
const A1 = 55
const at = (cents) => A1 * 2 ** (cents / 1200)
const place = (hz) => {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440))
  return { midi, name: 'A', octave: Math.floor(midi / 12) - 1, cents: 1200 * Math.log2(hz / (440 * 2 ** ((midi - 69) / 12))) }
}
const fine = (cents, heldSec = 1, level = 0.01) => ({ hz: at(cents), heldSec, rough: false, level })
const rough = (cents, level = 0.01) => ({ hz: at(cents), heldSec: 0, rough: true, level })

// Feeds readings from `from` ms, one every 21 ms, and returns what is shown after each.
function play(face, readings, from = 0) {
  return readings.map((reading, i) => {
    const t = from + i * 21
    return { t, ...face.update({ reading, at: t }, t, place) }
  })
}
const repeat = (n, make) => Array.from({ length: n }, (_, i) => make(i))

describe('tunerFace', () => {
  it('names the note at once, and holds the needle through the swing of the pluck', () => {
    // What the tracker sent for the first 0.65 s of an open D that is in tune (from a recording):
    // [cents, rough, held seconds]. It swings from 8 cents flat to 2 sharp before it settles.
    const d = [[-1.6, 1], [-1.6, 1], [-1.0, 1], [-0.9, 1], [-0.2, 1], [-8.3, 0, 0], [-4.5, 0, 0.07], [-1.4, 0, 0.09],
      [0.1, 0, 0.12], [0.8, 0, 0.14], [1.2, 0, 0.16], [2.2, 0, 0.16], [2.4, 0, 0.16], [2.1, 0, 0.16], [1.6, 0, 0.16],
      [1.4, 0, 0.16], [1.4, 0, 0.16], [1.3, 0, 0.16], [1.4, 0, 0.35], [1.6, 0, 0.35], [1.6, 0, 0.35], [1.5, 0, 0.35],
      [1.3, 0, 0.35], [1.2, 0, 0.35], [1.2, 0, 0.35], [1.1, 0, 0.35], [1.1, 0, 0.35], [1.0, 0, 0.35]]
    const face = createTunerFace()
    const shown = play(face, d.map(([c, isRough, held]) => (isRough ? rough(c) : fine(c, held))))
    expect(shown[0].note.name).toBe('A')
    expect(shown.slice(0, 18).every((s) => s.state === 'finding' && s.cents === null)).toBe(true)
    const after = shown.slice(18)
    expect(after.every((s) => s.state === 'live' && s.cents > 0.8 && s.cents < 2)).toBe(true) // never flat
  })

  it('follows the peg as it is turned, with little lag', () => {
    // Turning the peg moves the pitch 40 cents a second. The tracker stumbles now and then (rough
    // readings) because the note keeps moving; the needle must keep up all the same.
    const face = createTunerFace()
    const shown = play(face, repeat(100, (i) => (i % 15 < 3 ? rough : fine)(-40 + i * 0.84)))
    const lag = shown.slice(20).map((s, i) => -40 + (i + 20) * 0.84 - s.cents)
    expect(Math.max(...lag)).toBeLessThan(6) // behind by under 0.15 s
  })

  it('ignores a single odd reading', () => {
    const face = createTunerFace()
    const shown = play(face, [...repeat(60, () => fine(2)), fine(9), ...repeat(5, () => fine(2))])
    expect(shown[60].cents).toBeCloseTo(2, 1)
  })

  it('keeps the last reading on the glass when the note ends, instead of returning to zero', () => {
    const face = createTunerFace()
    play(face, repeat(60, () => fine(-6)))
    const after = face.update({ reading: null, at: 1300 }, 1300, place)
    expect(after.state).toBe('held')
    expect(after.cents).toBeCloseTo(-6, 1)
    const later = face.update({ reading: null, at: 1300 }, 5000, place)
    expect(later.state).toBe('held')
    expect(later.cents).toBeCloseTo(-6, 1)
  })

  it('goes quiet when readings stop arriving', () => {
    const face = createTunerFace()
    play(face, repeat(60, () => fine(1.5)))
    expect(face.update({ reading: fine(1.5), at: 1239 }, 1600, place).state).toBe('held')
  })

  it('does not throw the needle at a pluck again', () => {
    // What the tracker sent when an A was plucked again (from a recording): a burst that races
    // sharp, then readings around the note.
    const face = createTunerFace()
    play(face, repeat(60, () => fine(2.6)))
    const burst = [9.67, 14.18, 19.31, 30.55, 59.03, -2.67, -2.56, -1.56, -0.99, -0.36, 2.91, 1.65, 2.59, 3.62, 4.18].map((c) => rough(c, 0.03))
    const settling = repeat(10, (i) => fine(-3 + i, 0.16, 0.03)) // the attack swings through flat
    const shown = play(face, [...burst, ...settling, ...repeat(20, () => fine(3.2, 0.35, 0.03))], 1260)
    expect(shown.every((s) => s.state === 'live')).toBe(true)
    expect(Math.max(...shown.map((s) => s.cents))).toBeLessThan(4.5)
    expect(Math.min(...shown.map((s) => s.cents))).toBeGreaterThan(-1)
  })

  it('ignores a stray reading of another note, but follows a real change of note', () => {
    const face = createTunerFace()
    play(face, repeat(60, () => fine(0)))
    const stray = play(face, [rough(-110), ...repeat(5, () => fine(0))], 1260)
    expect(stray.every((s) => s.note.midi === 33)).toBe(true)
    const moved = play(face, repeat(20, () => rough(500)), 1400)
    expect(moved[moved.length - 1].note.midi).toBe(38)
    expect(moved[moved.length - 1].cents).toBeCloseTo(0, 1) // the new note's reading, not the old one's
  })

  it('treats the same note an octave up as the same note', () => {
    // As a low E fades, the tracker can end up hearing its octave. The glass keeps E1 and its reading.
    const face = createTunerFace()
    play(face, repeat(60, () => fine(2.6)))
    const shown = play(face, repeat(10, () => rough(1202.6)), 1260)
    expect(shown.every((s) => s.note.midi === 33 && s.cents !== null)).toBe(true)
  })

  it('keeps calling a string by its octave when it comes back from another note', () => {
    // Tuning a low E down past E♭ and back: on the way back the tracker may only hear its octave.
    const face = createTunerFace()
    play(face, repeat(60, () => fine(0)))
    play(face, repeat(20, () => fine(-100)), 1260)
    const back = play(face, repeat(30, () => fine(1200)), 1680)
    expect(back[back.length - 1].note.midi).toBe(33)
    expect(back[back.length - 1].note.octave).toBe(1)
  })

  it('lights up only after the note has stayed within a cent for half a second', () => {
    const face = createTunerFace()
    const shown = play(face, repeat(100, () => fine(0.6)))
    const lit = shown.filter((s) => s.tuned)
    expect(lit.length).toBeGreaterThan(0)
    expect(lit[0].t).toBeGreaterThanOrEqual(500) // half a second in the zone
    const off = createTunerFace()
    expect(play(off, repeat(100, () => fine(1.6))).some((s) => s.tuned)).toBe(false)
  })

  it('stops lighting up as soon as the note leaves the zone or ends', () => {
    const face = createTunerFace()
    play(face, repeat(100, () => fine(0)))
    const out = play(face, repeat(30, () => fine(4)), 2100)
    expect(out[out.length - 1].tuned).toBe(false)
    const face2 = createTunerFace()
    play(face2, repeat(100, () => fine(0)))
    expect(face2.update({ reading: null, at: 2200 }, 2200, place).tuned).toBe(false)
  })
})
