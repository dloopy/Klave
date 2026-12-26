import { useEffect, useRef } from 'react'
import { activeGroove } from '../engine/grooves'

const PAUSE_MS = 110 // the wheel has settled when it has not moved for this long

// Hear a setting as it is made: a voice as soon as it is chosen, a groove, a level or the mix once the
// wheel pauses on it. While the click runs the change is heard anyway, and the engine plays nothing extra.
export function useAudition(engine, settings) {
  const { voice, level, mix } = settings
  const groove = activeGroove(settings.groove.id, settings.meter)?.id ?? null
  const heard = useRef({ voice, level, mix, groove })

  useEffect(() => {
    const before = heard.current
    heard.current = { voice, level, mix, groove }
    const changed = (what) => before[what] !== heard.current[what]
    const soon = (play) => {
      const id = setTimeout(play, PAUSE_MS)
      return () => clearTimeout(id)
    }
    // The groove first: a setup can bring a groove and a voice at once, and then it is the drummer
    // who plays. A drummer who is no longer wanted stops there and then.
    if (changed('groove')) {
      if (groove) return soon(() => engine.auditionGroove())
      engine.stopAudition()
    }
    if (changed('voice')) engine.audition('down')
    else if (changed('level')) return soon(() => (groove ? engine.auditionGroove() : engine.audition('beat')))
    else if (changed('mix')) return soon(() => engine.audition('sub'))
    return undefined
  }, [engine, voice, level, mix, groove])
}
