// The tuner's two faces.
// Redrawn every frame from the latest reading; what to show is decided in `engine/tuner/tunerFace.js`. Two faces
// on the same measurement: a needle on a scale of cents, and a strobe, whose bands drift left when
// the note is flat and right when it is sharp, and stand still when it is in tune. Each band down
// runs twice as fast as the one above, so the bottom one shows a tenth of a cent the needle cannot.
import { useEffect, useRef } from 'react'
import { centsFromNote, midiToHz, nearestNote } from '../../engine/music'
import { createTunerFace } from '../../engine/tuner/tunerFace'
import { spring, useFrame } from './frame'

const SCALE = { x0: 116, x1: 330, y: 128 }
const SCALE_MID = (SCALE.x0 + SCALE.x1) / 2
// The needle's scale is opened up around the middle, where tuning happens: a cent either side is
// 11 px, three cents a quarter of the way out, and the ends still reach fifty.
const SCALE_SPREAD = 3
const centsToX = (c) => {
  const k = Math.min(1, Math.log1p(Math.abs(c) / SCALE_SPREAD) / Math.log1p(50 / SCALE_SPREAD))
  return Math.sign(c) * k * ((SCALE.x1 - SCALE.x0) / 2)
}
const TICKS = [0, 1, 2, 3, 5, 10, 20, 30, 50]
const NUMBERED = [5, 10]
const BANDS = [0, 1, 2, 3]
const SEGMENT = 26        // width of one light-and-dark pair of a strobe band
const IN_TUNE_CENTS = 1   // drawn zone; tunerFace lights up within the same

// "+3.2", "−0.41", and a plain "0.00" when it rounds to nothing either way.
const signed = (value, digits) => {
  const text = Math.abs(value).toFixed(digits)
  return Number(text) === 0 ? text : `${value < 0 ? '−' : '+'}${text}`
}

export function TunerScene({ readingRef, mode, target, a4 }) {
  const root = useRef(null)
  const note = useRef(null)
  const sharp = useRef(null)
  const octave = useRef(null)
  const cents = useRef(null)
  const hertz = useRef(null)
  const needle = useRef(null)
  const flat = useRef(null)
  const sharpWord = useRef(null)
  const bands = useRef([])
  const state = useRef({ face: createTunerFace(), shown: spring(190, 22), drift: [0, 0, 0, 0], name: '' })
  // A new A4 or a new target note names notes differently: start the glass afresh.
  useEffect(() => { state.current.face = createTunerFace() }, [target, a4])

  useFrame((t, dt) => {
    const s = state.current
    // `target` counts semitones from E; a pitch class counts from C.
    const place = (hz) => (target < 0 ? nearestNote(hz, a4) : centsFromNote(hz, (4 + target) % 12, a4))
    const face = s.face.update(readingRef.current, performance.now(), place)
    if (root.current) {
      root.current.dataset.state = face.state
      root.current.dataset.live = face.state === 'live' ? 'true' : 'false'
      root.current.dataset.tuned = face.tuned ? 'true' : 'false'
    }
    // Which way the note is off, in words, so the player knows which way to turn the peg.
    const side = face.cents === null || Math.abs(face.cents) <= IN_TUNE_CENTS ? '' : face.cents < 0 ? 'flat' : 'sharp'
    flat.current?.setAttribute('data-active', side === 'flat' ? 'true' : 'false')
    sharpWord.current?.setAttribute('data-active', side === 'sharp' ? 'true' : 'false')
    const label = face.note ? `${face.note.name}${face.note.octave}` : ''
    if (label !== s.name) {
      s.name = label
      if (note.current) note.current.textContent = face.note ? face.note.name[0] : '–'
      if (sharp.current) sharp.current.textContent = face.note?.name.length > 1 ? '♯' : ''
      if (octave.current) octave.current.textContent = face.note ? String(face.note.octave) : ''
    }
    const settled = face.cents !== null
    if (cents.current) cents.current.textContent = settled ? signed(face.cents, 1) : face.note ? '…' : ''
    const hz = settled ? midiToHz(face.note.midi, a4) * 2 ** (face.cents / 1200) : null
    if (hertz.current) hertz.current.textContent = hz ? `${hz.toFixed(hz < 100 ? 2 : 1)} Hz` : ''

    // The needle stays where it was while a new note settles and after the note ends.
    if (settled) {
      const shown = s.shown.step(Math.max(-50, Math.min(50, face.cents)), dt)
      needle.current?.setAttribute('transform', `translate(${centsToX(shown).toFixed(2)} 0)`)
    }

    // The strobe: each band moves at the difference between what is played and what is wanted,
    // and stands still when nothing is being measured.
    const wrong = face.state === 'live' ? hz - midiToHz(face.note.midi, a4) : 0
    BANDS.forEach((b) => {
      s.drift[b] = (s.drift[b] + wrong * 2 ** b * dt * SEGMENT) % SEGMENT
      bands.current[b]?.setAttribute('patternTransform', `translate(${s.drift[b].toFixed(2)} 0)`)
    })
  })

  return (
    <g ref={root} className="tuner-scene" data-state="idle" data-live="false" data-tuned="false" data-mode={mode}>
      <text ref={note} className="s-big tuner-note" x={23} y={140} style={{ fontSize: 80 }}>–</text>
      <text ref={sharp} className="tuner-sharp" x={64} y={100} />
      <text ref={octave} className="tuner-octave" x={66} y={140} />
      <text ref={cents} className="tuner-cents" x={SCALE.x0} y={100} />
      <text className="s-mini" x={SCALE.x0 + 66} y={100}>cents</text>
      <text ref={hertz} className="s-mini" x={SCALE.x1} y={100} textAnchor="end" />

      {mode === 'needle' ? (
        <g className="tuner-needle-view">
          <path className="tuner-zone" d={`M${SCALE_MID - centsToX(IN_TUNE_CENTS)} ${SCALE.y - 14}h${centsToX(IN_TUNE_CENTS) * 2}v20h${-centsToX(IN_TUNE_CENTS) * 2}z`} />
          <path className="scene-line is-faint" d={`M${SCALE.x0} ${SCALE.y}H${SCALE.x1}`} />
          {TICKS.flatMap((c) => (c === 0 ? [0] : [-c, c])).map((c) => (
            <path key={c} className={c === 0 ? 'scene-line' : 'scene-tick'} d={`M${SCALE_MID + centsToX(c)} ${SCALE.y}v${c === 0 ? -12 : NUMBERED.includes(Math.abs(c)) || Math.abs(c) === 50 ? -7 : -4}`} />
          ))}
          {NUMBERED.flatMap((c) => [-c, c]).map((c) => (
            <text key={c} className="s-mini" x={SCALE_MID + centsToX(c)} y={SCALE.y + 15} textAnchor="middle">{Math.abs(c)}</text>
          ))}
          <text ref={flat} className="s-mini" x={SCALE.x0} y={SCALE.y + 15}>flat</text>
          <text className="s-mini" x={SCALE_MID} y={SCALE.y + 15} textAnchor="middle">0</text>
          <text ref={sharpWord} className="s-mini" x={SCALE.x1} y={SCALE.y + 15} textAnchor="end">sharp</text>
          <g ref={needle}>
            <path className="tuner-needle" d={`M${SCALE_MID} ${SCALE.y + 4}V${SCALE.y - 17}`} />
            <circle className="tuner-needle-head" cx={SCALE_MID} cy={SCALE.y - 20} r="3.2" />
          </g>
        </g>
      ) : (
        <g className="tuner-strobe-view">
          <defs>
            {BANDS.map((b) => (
              <pattern key={b} id={`strobe-${b}`} ref={(el) => { bands.current[b] = el }} width={SEGMENT} height="12" patternUnits="userSpaceOnUse">
                <rect width={SEGMENT / 2} height="12" />
              </pattern>
            ))}
            <clipPath id="strobe-window"><rect x={SCALE.x0} y="107" width={SCALE.x1 - SCALE.x0} height="38" rx="4" /></clipPath>
          </defs>
          <g clipPath="url(#strobe-window)">
            {BANDS.map((b) => (
              <rect key={b} className="strobe-band" x={SCALE.x0 - SEGMENT} y={107 + b * 10} width={SCALE.x1 - SCALE.x0 + SEGMENT * 2} height="8" fill={`url(#strobe-${b})`} />
            ))}
          </g>
          <path className="strobe-mark" d={`M${SCALE_MID} 105v-3M${SCALE_MID} 147v2`} />
        </g>
      )}
    </g>
  )
}
