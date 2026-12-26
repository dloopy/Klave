import { useEffect, useRef, useState } from 'react'
import { prefetchWorklet, problemOf } from '../engine/input/WorkletListener'

const OFF = Object.freeze({ status: 'off', listener: null })

// Keeps a listener on the audio input while `on`, and says how that is going. The tuner and Pocket
// both run on this. `create(onLost)` makes the listener. Returns { status, listener }:
//   status: 'off' | 'starting' | 'listening', or what stops it:
//           'blocked' (not allowed) | 'missing' (no input) | 'unsupported' | 'unloaded' (its file)
//   listener: the one that is listening, or null
export function useListener({ on, deviceId, inputs, worklet, create, onOpen }) {
  const [state, setState] = useState(OFF)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef({})
  latest.current = { create, onOpen }

  useEffect(() => { prefetchWorklet(worklet) }, [worklet])

  useEffect(() => {
    if (!on) return undefined
    let current = true
    const again = () => { if (current) setAttempt((n) => n + 1) }
    const listener = latest.current.create(again) // unplugged or taken away: open what there is now
    setState({ status: 'starting', listener: null })
    listener.start(deviceId).then(() => {
      if (!current) return
      setState({ status: 'listening', listener })
      latest.current.onOpen()
    }).catch((error) => {
      listener.stop()
      const problem = problemOf(error)
      if (current && problem) setState({ status: problem, listener: null })
    })
    return () => {
      current = false
      listener.stop()
      setState(OFF)
    }
  }, [on, deviceId, attempt])

  // There was no input to listen to, and now the list has changed: try again.
  const missing = state.status === 'missing'
  useEffect(() => { if (missing) setAttempt((n) => n + 1) }, [inputs]) // eslint-disable-line react-hooks/exhaustive-deps

  return state
}
