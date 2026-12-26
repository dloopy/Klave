// What one beat plays, worked out from the settings alone: no audio, no clock, no state. The scheduler
// turns the answer into sound, the screen draws it, and Pocket measures against it.
import { DRUMS } from './drums'
import { followBeat, grooveBeat, hitKind } from './grooves'
import { articulation, isGapBar, shiftOffset, subGain, tickOffsets } from './music'

export const drumSound = ({ drum, stroke }) => ({ drum, stroke, group: DRUMS[drum].choke ? `kit:${DRUMS[drum].choke}` : null, level: 1 })
export const clickSound = (cfg, kind) => ({ voice: cfg.voice, kind, group: `voice:${cfg.voice}`, level: kind === 'sub' ? subGain(cfg.mix) : 1 })

// The steps of a groove within one beat: [{ at, hits }].
export const grooveSteps = (cfg, groove, bar, beat) => (groove.follows
  ? followBeat(cfg.accents[beat] ?? 2, beat, cfg.per, cfg.swing)
  : grooveBeat(groove, bar, beat, cfg.meter.n, cfg.swing))

// The drums a groove can call for, the count-in's sticks included.
export const drumsOf = (groove) => ['rim', ...(groove.follows ? ['kick', 'snare', 'hat'] : Object.keys(groove.rows))]

// One beat of the count-in: plain, never divided or silenced. A drummer counts in on the sticks.
export function countBeat(cfg, groove, beat) {
  const kind = beat === 0 ? 'down' : 'beat'
  const sound = groove ? drumSound({ drum: 'rim', stroke: beat === 0 ? 'hard' : 'medium' }) : clickSound(cfg, kind)
  return { at: 0, sounds: [sound], onGrid: false, tick: { bar: 0, beat, sub: 0, at: 0, kind, silent: null, count: true } }
}

// Everything that happens in one beat, in the order it is heard:
//   { events: [{ at, sounds, onGrid, tick }], sounds }
// `at` is where in the beat, as a fraction; a shifted click can fall in the beat after (at ≥ 1).
// `tick` is what the screen is told, or null; `onGrid` marks a moment Pocket measures against;
// `sounds` says whether the beat itself is heard.
// `dropped` and `nextDropped`: whether this beat, and the one after it, are left out at random.
export function playBeat(cfg, groove, { bar, beat, dropped, nextDropped }) {
  const hushOf = (inBar, isDropped) => (isGapBar(inBar, cfg.gap) ? 'gap' : isDropped ? 'drop' : null)
  const hushed = hushOf(bar, dropped)
  const hushedNext = hushOf(beat + 1 === cfg.meter.n ? bar + 1 : bar, nextDropped)
  const events = []
  let sounds = false

  if (groove) {
    grooveSteps(cfg, groove, bar, beat).forEach(({ at, hits }, sub) => {
      const silent = hushed ?? (hits.length === 0 ? 'mute' : null)
      if (sub === 0) sounds = !silent
      // Each step is drawn on the string by its heaviest drum.
      const tick = hits.length > 0 || sub === 0
        ? { bar, beat, sub, at, kind: hits.length ? hitKind(hits) : null, silent, count: false, drums: hits }
        : null
      events.push({ at, sounds: silent ? [] : hits.map(drumSound), onGrid: true, tick })
    })
  }

  if (!groove || cfg.groove.click) {
    // The click: alone, or kept on top of the drums. Shift moves it off the beat; the beat itself stays
    // where it is, for the ball on the screen and for Pocket.
    const shift = shiftOffset(cfg.shift, cfg.swing)
    if (!groove && shift > 0) events.push({ at: 0, sounds: [], onGrid: true, tick: null })
    tickOffsets(cfg.per, cfg.swing).forEach((offset, sub) => {
      const at = offset + shift
      const kind = sub > 0 ? 'sub' : articulation(cfg.accents[beat] ?? 2, beat)
      // A click is silenced by the beat it is heard in, not by the one it was moved from.
      const silent = (at < 1 - 1e-9 ? hushed : hushedNext) ?? (kind === null ? 'mute' : null)
      if (!groove && sub === 0) sounds = !silent
      events.push({
        at,
        sounds: silent ? [] : [clickSound(cfg, kind)],
        onGrid: !groove,
        tick: groove ? null : { bar, beat, sub, at, kind, silent, count: false, shifted: shift > 0 },
      })
    })
  }

  events.sort((a, b) => a.at - b.at)
  return { events, sounds }
}

// Whether a beat will be heard, so a drawn stick can wind up for it or stay down.
export function beatSounds(cfg, groove, { bar, beat, dropped }) {
  if (dropped || isGapBar(bar, cfg.gap)) return false
  return groove ? grooveSteps(cfg, groove, bar, beat)[0].hits.length > 0 : (cfg.accents[beat] ?? 2) > 0
}
