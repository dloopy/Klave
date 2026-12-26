import { useEffect, useRef } from 'react'
import { TunerListener, tunerWorklet } from '../engine/tuner/TunerListener'
import { useListener } from './useListener'

const NOTHING = Object.freeze({ reading: null, level: 0, at: 0 })

// Runs the tuner while `on`. The readings arrive about 47 times a second, far too often to render
// from, so they are kept in a ref for the display to read on each frame. Returns:
//   status, label: how listening is going (see useListener), and the name of the input
//   readingRef: { reading, level, at } — reading is { hz, heldSec, … } or null for silence;
//               `at` is when it arrived (performance.now)
export function useTuner(engine, input, { on, deviceId, inputs, onOpen }) {
  const readingRef = useRef(NOTHING)
  const { status, listener } = useListener({
    on, deviceId, inputs, onOpen, worklet: tunerWorklet,
    create: (onLost) => new TunerListener(engine, input, {
      onLost,
      onReading: (reading, level) => { readingRef.current = { reading, level, at: performance.now() } },
    }),
  })
  // What was heard last is not carried over to the next time, or to another input.
  useEffect(() => { if (status !== 'listening') readingRef.current = NOTHING }, [status])

  return { status, label: listener?.label ?? '', readingRef }
}
