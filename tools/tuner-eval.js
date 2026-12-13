// Scores the tuner against real recordings: every clip in test-audio/ (made with tools/recorder)
// goes through the pitch tracker and the glass's logic exactly as in the browser, frame by frame,
// and this reports what a player would see. Run: npm run eval:tuner [clip …]
//
// For a clip of one held note the truth is what the tracker measures once the string has settled
// (2.5 to 6 s after the pluck). Scored per clip:
//   shown   seconds from the pluck until the needle first shows a reading
//   wrong   seconds the needle pointed the wrong way: flat when the string is sharp, or sharp when
//           it is flat (beyond the 1-cent zone either side)
//   flips   times the needle crossed from flat to sharp or back on the same note
//   worst   the furthest the needle strayed from the truth, in cents
//   frozen  the longest the needle sat still (within 0.3 cent) while the tracker's precise readings
//           were more than 3 cents away from it: a needle that does not follow the string
import fs from 'node:fs'
import path from 'node:path'
import { PitchTracker } from '../src/engine/tuner/pitch.js'
import { createTunerFace } from '../src/components/scenes/tunerFace.js'
import { nearestNote } from '../src/engine/music.js'

const DIR = path.resolve('test-audio')
const FRAME_MS = 1000 / 60
const ZONE = 1
// Clips whose pitch moves on purpose: only flips are scored, as there is no single truth.
const MOVING = new Set(['e-turn'])

function load(file) {
  const b = fs.readFileSync(file)
  const format = b.readUInt16LE(20)
  const sr = b.readUInt32LE(24)
  const data = b.subarray(44)
  if (format === 3) return { sr, x: new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)) }
  const pcm = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))
  return { sr, x: Float32Array.from(pcm, (v) => v / 32768) }
}

// Every reading the tracker gives, and every frame of the glass.
export function run(x, sr) {
  const tracker = new PitchTracker(sr)
  const face = createTunerFace()
  const place = (hz) => nearestNote(hz, 440)
  const readings = []
  const frames = []
  let latest = { reading: null, at: 0 }
  let nextFrame = 0
  for (let i = 0; i + 128 <= x.length; i += 128) {
    const t = ((i + 128) / sr) * 1000
    const r = tracker.process(x.subarray(i, i + 128))
    if (r !== undefined) {
      latest = { reading: r, at: t }
      readings.push({ t, r })
    }
    while (nextFrame <= t) {
      frames.push({ t: nextFrame, ...face.update(latest, nextFrame, place) })
      nextFrame += FRAME_MS
    }
  }
  return { readings, frames }
}

const side = (c) => (c > ZONE ? 1 : c < -ZONE ? -1 : 0)

export function score(name, { readings, frames }) {
  const onset = readings.find((q) => q.r)?.t
  if (onset === undefined) return { name, note: 'no note heard' }
  const settled = readings.filter((q) => q.r && !q.r.rough && q.t > onset + 2500 && q.t < onset + 6000)
    .map((q) => nearestNote(q.r.hz, 440).cents).sort((a, b) => a - b)
  const truth = MOVING.has(name) || !settled.length ? null : settled[settled.length >> 1]
  const shownFrames = frames.filter((f) => f.cents !== null && f.t >= onset)
  const first = shownFrames[0]
  let wrong = 0
  let flips = 0
  let worst = 0
  let last = 0
  let lastNote = null
  let frozen = 0
  let still = null // { since, cents } while the needle sits still and the string is elsewhere
  let r = 0
  let precise = null
  for (const f of shownFrames) {
    while (r < readings.length && readings[r].t <= f.t) {
      const q = readings[r++].r
      precise = q && !q.rough ? nearestNote(q.hz, 440).cents : precise
    }
    const s = side(f.cents)
    if (f.note?.midi !== lastNote) { last = 0; lastNote = f.note?.midi } // a new note has its own zero
    if (s && last && s !== last) flips += 1
    if (s) last = s
    if (truth !== null) {
      if (s && side(truth) && s === -side(truth)) wrong += FRAME_MS
      worst = Math.max(worst, Math.abs(f.cents - truth))
    }
    const away = f.state === 'live' && precise !== null && Math.abs(precise - f.cents) > 3
    if (away && still && Math.abs(f.cents - still.cents) <= 0.3) frozen = Math.max(frozen, f.t - still.since)
    else still = away ? { since: f.t, cents: f.cents } : null
  }
  return {
    name,
    truth: truth === null ? '–' : truth.toFixed(1),
    shown: first ? ((first.t - onset) / 1000).toFixed(2) : 'never',
    wrong: truth === null ? '–' : (wrong / 1000).toFixed(2),
    flips,
    worst: truth === null ? '–' : worst.toFixed(1),
    frozen: (frozen / 1000).toFixed(2),
  }
}

{
  const wanted = process.argv.slice(2).filter((a) => a !== '--')
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.wav') && f !== 'silence.wav')
    .filter((f) => !wanted.length || wanted.includes(f.replace('.wav', '')))
  const rows = files.map((f) => score(f.replace('.wav', ''), run(...Object.values(load(path.join(DIR, f))).reverse())))
  const cols = ['name', 'truth', 'shown', 'wrong', 'flips', 'worst', 'frozen']
  console.log(cols.map((c) => c.padStart(c === 'name' ? 12 : 7)).join(''))
  for (const r of rows) console.log(cols.map((c) => String(r[c] ?? r.note ?? '').padStart(c === 'name' ? 12 : 7)).join(''))
}
