import { useEffect, useRef } from 'react'
import { KEYS } from '../state/params'
import { SETUP_COUNT } from '../state/setups'
import { createHold } from './hold'

// The number a key stands for, wherever the layout puts its digits: a French keyboard needs Shift
// for them, so the place of the key counts, not the character it types. The keypad is different: with
// Num Lock off its digits are Home, End and the arrows, so there it is the character that counts.
export function digitOf(e) {
  const place = /^Digit([0-9])$/.exec(e.code ?? '')
  return place ? place[1] : /^[0-9]$/.test(e.key) ? e.key : null
}

// The whole device from the keyboard, without reaching for the mouse. `actions`:
//   toggle, tap(at), turn(steps), coarse() → steps per Shift + arrow, nextField(±1) → whether there
//   was one, close, pressKey(id), recall(index), store(index)
export function useShortcuts(actions) {
  const latest = useRef(actions)
  latest.current = actions

  useEffect(() => {
    // Shift and a number is a setup: a tap recalls it, holding the number stores, like the buttons.
    const held = new Map() // key code → its hold

    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const act = latest.current
      const digit = digitOf(e)
      if (e.shiftKey && digit !== null) {
        const index = Number(digit) - 1
        if (index < 0 || index >= SETUP_COUNT) return
        e.preventDefault()
        if (e.repeat) return
        const hold = createHold({ onTap: () => latest.current.recall(index), onHold: () => latest.current.store(index) })
        held.get(e.code)?.cancel()
        held.set(e.code, hold)
        hold.begin()
        return
      }
      if (e.key === ' ') {
        // A focused control takes its own Space.
        if (e.target instanceof Element && e.target.closest('button, [role="button"], [role="tab"], a')) return
        e.preventDefault()
        if (!e.repeat) act.toggle()
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        act.turn((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? act.coarse() : 1))
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (act.nextField(e.key === 'ArrowRight' ? 1 : -1)) e.preventDefault()
      } else if (e.key === 'Escape') {
        act.close()
      } else if (e.repeat) {
        // Everything below is a single press.
      } else if (e.key.toLowerCase() === 't') {
        act.tap(e.timeStamp)
      } else if (digit !== null) {
        const key = KEYS.find((item) => item.shortcut === digit)
        if (key) act.pressKey(key.id)
      }
    }
    const onKeyUp = (e) => {
      held.get(e.code)?.end()
      held.delete(e.code)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      held.forEach((hold) => hold.cancel())
    }
  }, [])
}
