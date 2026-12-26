import { useEffect, useRef, useState } from 'react'

export const HOLD_MS = 600 // how long a press is held to store; the bar in device.css fills in the same time

// One press that means two things: let go soon, it is a tap; keep it down, it is a hold, which acts
// while still down. `cancel` is for a press that slid away. A window that loses the focus never hears
// the release, so that cancels the press too. `onChange(holding)` is for drawing it.
export function createHold({ onTap, onHold, onChange }) {
  let timer = null
  const drop = () => {
    if (timer === null) return false
    clearTimeout(timer)
    timer = null
    window.removeEventListener('blur', drop)
    document.removeEventListener('visibilitychange', drop)
    onChange?.(false)
    return true
  }
  return {
    begin() {
      drop()
      timer = setTimeout(() => { if (drop()) onHold() }, HOLD_MS)
      window.addEventListener('blur', drop)
      document.addEventListener('visibilitychange', drop)
      onChange?.(true)
    },
    end() { if (drop()) onTap() },
    cancel() { drop() },
  }
}

// The same for a component. Returns { holding, begin, end, cancel }.
export function useHold(onTap, onHold) {
  const [holding, setHolding] = useState(false)
  const latest = useRef({})
  latest.current = { onTap, onHold }
  const [hold] = useState(() => createHold({
    onTap: () => latest.current.onTap(), onHold: () => latest.current.onHold(), onChange: setHolding,
  }))
  useEffect(() => hold.cancel, [hold])
  return { holding, ...hold }
}
