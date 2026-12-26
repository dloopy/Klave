import { useEffect, useRef } from 'react'

// Turn a run of small movements into whole steps, keeping the remainder for the next movement.
export function accumulate(acc, delta, detent) {
  const total = acc + delta
  const steps = Math.trunc(total / detent)
  return { steps, acc: total - steps * detent }
}

const NOTCH_PX = 100 // what one notch of a mouse wheel scrolls; a trackpad sends many small amounts
const LINE_PX = 33   // …which Firefox may count as three lines instead

const angleAt = (el, x, y) => {
  const r = el.getBoundingClientRect()
  return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI
}

// Makes an element behave like a wheel: drag around its centre, or scroll over it.
// `detent` is degrees per step; `onStep(steps)` gets whole steps; `onRotate(deg)` gets every movement
// so the wheel can be drawn turning.
export function useRotary(ref, { detent, onStep, onRotate }) {
  const latest = useRef({})
  latest.current = { detent, onStep, onRotate }

  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    let finger = null // the pointer that is turning the wheel: a second one resting on it is ignored
    let last = 0
    let acc = 0

    const move = (deg) => {
      const { detent: d, onStep: step, onRotate: rotate } = latest.current
      rotate?.(deg)
      const next = accumulate(acc, deg, d)
      acc = next.acc
      if (next.steps !== 0) {
        step(next.steps)
        // Each notch of the wheel is felt under the finger, on phones that can.
        navigator.vibrate?.(4)
      }
    }

    const down = (e) => {
      if (e.button > 0 || finger !== null) return
      finger = e.pointerId
      el.setPointerCapture?.(finger)
      last = angleAt(el, e.clientX, e.clientY)
      acc = 0
      el.dataset.turning = 'true'
    }
    const drag = (e) => {
      if (e.pointerId !== finger) return
      const angle = angleAt(el, e.clientX, e.clientY)
      let delta = angle - last
      if (delta > 180) delta -= 360
      if (delta < -180) delta += 360
      last = angle
      move(delta)
    }
    const up = (e) => {
      if (e.pointerId !== finger) return
      finger = null
      delete el.dataset.turning
    }
    const wheel = (e) => {
      if (e.ctrlKey || e.metaKey) return // zooming the page: a pinch on a trackpad arrives like this
      e.preventDefault()
      const px = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaY
      move((-px / NOTCH_PX) * latest.current.detent)
    }

    const listeners = { pointerdown: down, pointermove: drag, pointerup: up, pointercancel: up, lostpointercapture: up }
    for (const type in listeners) el.addEventListener(type, listeners[type])
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      for (const type in listeners) el.removeEventListener(type, listeners[type])
      el.removeEventListener('wheel', wheel)
    }
  }, [ref])
}
