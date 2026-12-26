import { useCallback, useEffect, useRef, useState } from 'react'
import { resolveSource } from '../engine/input/AudioInput'
import { PocketListener, pocketWorklet } from '../engine/pocket/PocketListener'
import { dropBefore } from '../engine/Tape'
import { useListener } from './useListener'

const KEEP = 16        // notes shown and averaged
const REMEMBER_SEC = 60 // notes kept for playing back: longer than any take
const last = (list) => list.slice(-KEEP)

// Runs the pocket meter while `on`. `source` is 'auto' | 'mic' | 'line'; `latencyMs` is the delay the
// player has measured or set, null if none. Returns:
//   status:  how listening is going (see useListener), or 'calibrating'
//   label:   the name of the input being listened to
//   estimate: the delay the browser reports, in ms, or null; used while there is no better one
//   notes:   the last few notes heard, as { id, offsetMs } (positive = late)
//   levelRef: the input level, 0–1, updated without re-rendering
//   calibrate(): measures the click-to-input delay; resolves to ms, null if the clicks were not heard,
//            or undefined if it was interrupted
//   clear(): forget the notes heard so far
//   listen(): play the last bars back, the player's own playing laid over the click
export function usePocket(engine, input, { on, deviceId, inputs, source, voice, latencyMs, onOpen }) {
  const [notes, setNotes] = useState([])
  const [calibrating, setCalibrating] = useState(false)
  const levelRef = useRef(0)
  const nextId = useRef(0)
  const run = useRef([]) // the notes of the current run, with the time each was played, for playing back

  const { status, listener } = useListener({
    on, deviceId, inputs, onOpen, worklet: pocketWorklet,
    create: (onLost) => new PocketListener(engine, input, {
      onLost,
      onNote: ({ offsetMs, time }) => {
        const note = { id: nextId.current++, offsetMs, time }
        run.current.push(note)
        dropBefore(run.current, time - REMEMBER_SEC)
        setNotes((list) => last([...list, note]))
      },
      onLevel: (level) => { levelRef.current = level },
    }),
  })
  const label = listener?.label ?? ''
  const estimate = listener?.estimateMs ?? null

  const clear = useCallback(() => {
    run.current = []
    setNotes([])
  }, [])

  useEffect(() => { if (on) clear() }, [on, clear])
  useEffect(() => { if (!listener) levelRef.current = 0 }, [listener])
  useEffect(() => { listener?.setSource(resolveSource(source, label)) }, [listener, source, label])
  useEffect(() => { listener?.setVoice(voice) }, [listener, voice])
  useEffect(() => { listener?.setLatency(latencyMs ?? estimate) }, [listener, latencyMs, estimate])

  const calibrate = useCallback(async () => {
    if (!listener) return undefined
    setCalibrating(true)
    const ms = await listener.calibrate()
    setCalibrating(false)
    return ms
  }, [listener])

  // Play the last bars back. The notes land in the lane again as they are heard.
  const listen = useCallback(async () => {
    const { take } = engine
    if (!take) return false
    const recording = await listener?.recording(take)
    // The recording takes a moment to arrive, and something else may have begun meanwhile.
    if (engine.running || engine.take !== take || !engine.replay(recording ?? null)) return false
    const heard = run.current.filter((note) => note.time >= take.from && note.time < take.to)
    setNotes([])
    let shown = 0
    const follow = () => {
      const now = engine.replayTime()
      if (now === null) return
      let next = shown
      while (next < heard.length && heard[next].time <= now) next += 1
      if (next !== shown) {
        const fresh = heard.slice(shown, next)
        shown = next
        setNotes((list) => last([...list, ...fresh]))
      }
      requestAnimationFrame(follow)
    }
    requestAnimationFrame(follow)
    return true
  }, [engine, listener])

  return { status: calibrating && listener ? 'calibrating' : status, label, estimate, notes, levelRef, calibrate, clear, listen }
}
