// What the tuner's glass shows, decided from the stream of readings. No drawing and no clock of its
// own: TunerScene calls `update` every frame with the latest reading and the time.
//
// Two moments, measured on recordings of a real bass (npm run eval:tuner):
//   A pluck. For about 0.4 s the string and the tracker are both settling and the readings swing
//   5 to 15 cents either way, across zero for a string that is nearly in tune. Showing that sends
//   the needle from flat to sharp on every pluck. So after a pluck the glass names the note and
//   holds the needle until the tracker says the pitch is steady (it has agreed with itself for
//   0.3 s). A string plucked again mid-note is a pluck too: it is told by its level jumping.
//   A ringing note. Now the needle follows every reading at once, so turning the peg moves it,
//   leaving out only a reading that disagrees with the last few.
// When the note ends the last reading stays (a needle back at zero looks like "in tune"), and the
// glass lights up only after the note has stayed within a cent for half a second.

const STALE_MS = 260     // no reading for this long: nothing is coming in
const STEADY_SEC = 0.3   // a pluck is over once the tracker's reading has held this long…
const PLUCK_MS = 250     // …and at least this long has passed since the level last jumped
const JUMP = 1.4         // the level rising this much over the last few readings is a pluck
const LEVELS = 6         // readings the jump is measured over (≈ 140 ms)
const AGREE = 4          // readings compared…
const OUTLIER_CENTS = 4  // …and one further than this from their middle is a stray, and ignored
const SMOOTH_SEC = 0.1   // how quickly the needle follows precise readings
const SMOOTH_ROUGH = 0.3 // …and the rough ones, which wander by a few cents
const NEW_NOTE = 4       // readings in a row of another note before the glass follows it (≈ 85 ms)
const TUNED_CENTS = 1    // the in-tune zone, either side of the note
const TUNED_MS = 500     // how long the note must stay in it before the glass lights up

export function createTunerFace() {
  let note = null        // { midi, name, octave } being shown
  let cents = null       // smoothed, null until the first pluck has settled
  let lastAt = -Infinity // when the latest reading arrived (ms)
  let ended = false      // the latest reading was silence
  let pluckAt = null     // when the level last jumped; null once the pluck has settled
  let levels = []        // the level of the last few readings
  let recent = []        // the last few readings of this note, in cents
  let movedAt = 0        // when the needle last moved, for the smoothing
  let other = null       // another note being heard, and how many times in a row
  let zoneSince = null   // when the note entered the in-tune zone
  const seen = new Map() // pitch class → the midi it was last shown at

  function hear(reading, t, place) {
    lastAt = t
    if (!reading) {
      ended = true
      levels = []
      recent = []
      zoneSince = null
      return
    }
    // A pluck: the first sound after silence, or the level jumping while a note rings.
    if (ended || !levels.length || reading.level > Math.min(...levels) * JUMP) {
      pluckAt = t
      recent = []
      zoneSince = null
    }
    ended = false
    levels.push(reading.level)
    if (levels.length > LEVELS) levels.shift()

    let where = place(reading.hz)
    // The same note an octave away is still that note (a fading low E can be heard by its octave),
    // and a note that comes back an octave above where it was last shown is the same string.
    if (note && where.midi !== note.midi && (where.midi - note.midi) % 12 === 0) where = { ...where, midi: note.midi, octave: note.octave }
    const before = seen.get(((where.midi % 12) + 12) % 12)
    if (before !== undefined && where.midi === before + 12) where = { ...where, midi: before, octave: where.octave - 1 }
    if (!note || where.midi !== note.midi) {
      // Another note. A stray reading during a pluck is ignored; a few in a row is a new note.
      other = other && other.midi === where.midi ? { midi: where.midi, count: other.count + 1 } : { midi: where.midi, count: 1 }
      if (note && other.count < NEW_NOTE) return
      note = { midi: where.midi, name: where.name, octave: where.octave }
      seen.set(((note.midi % 12) + 12) % 12, note.midi)
      cents = null
      recent = []
      zoneSince = null
      other = null
    } else {
      other = null
    }

    // After a pluck, hold the needle until the pitch is steady. (A new note reached by turning the
    // peg has no pluck: it is shown at once.)
    if (pluckAt !== null) {
      if (reading.rough || reading.heldSec < STEADY_SEC || t - pluckAt < PLUCK_MS) return
      pluckAt = null
      cents = where.cents
      recent = [where.cents]
      movedAt = t
      return
    }

    // A ringing note: follow it, leaving out strays.
    recent.push(where.cents)
    if (recent.length > AGREE) recent.shift()
    if (recent.length >= 3 && Math.abs(where.cents - median(recent)) > OUTLIER_CENTS) return
    if (cents === null) {
      cents = where.cents
    } else {
      const k = 1 - Math.exp(-(t - movedAt) / 1000 / (reading.rough ? SMOOTH_ROUGH : SMOOTH_SEC))
      cents += (where.cents - cents) * k
    }
    movedAt = t
    // Only precise readings decide whether the note is in tune.
    if (reading.rough) return
    if (Math.abs(cents) <= TUNED_CENTS) zoneSince ??= t
    else zoneSince = null
  }

  return {
    // latest: { reading, at } as useTuner keeps it. place(hz) → { midi, name, octave, cents }.
    // Returns { state, note, cents, tuned }; state is 'idle' (nothing heard yet), 'finding' (a note
    // heard, no reading yet), 'live', or 'held' (the note has ended; its last reading stays).
    update(latest, now, place) {
      if (latest.at > lastAt) hear(latest.reading, latest.at, place)
      const quiet = ended || now - lastAt > STALE_MS
      const state = !note ? 'idle' : quiet ? 'held' : cents === null ? 'finding' : 'live'
      const tuned = state === 'live' && zoneSince !== null && lastAt - zoneSince >= TUNED_MS
      return { state, note, cents, tuned }
    },
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
