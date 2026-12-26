import { useCallback, useEffect, useRef, useState } from 'react'
import { STORAGE_KEY, applySetup, describeSetup, loadSetups, storeSetup, toSetup } from '../state/setups'

const NOTICE_MS = 2400 // how long a word about a setup stays on the glass

// The five setups: a press recalls one, a hold stores the current settings in its place.
// `notice` is a passing word for the glass, e.g. "Setup 2 · Funk · 96".
export function useSetups(settings, setSettings) {
  const [setups, setSetups] = useState(() => loadSetups())
  const [notice, setNotice] = useState(null)
  const now = useRef({})
  now.current = { settings, setups }

  // Stored from another tab.
  useEffect(() => {
    const onStorage = (e) => { if (e.key === STORAGE_KEY) setSetups(loadSetups()) }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // A new object each time, so saying the same thing twice starts its time again.
  const say = useCallback((text) => setNotice({ text }), [])
  useEffect(() => {
    if (!notice) return undefined
    const id = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(id)
  }, [notice])

  const recall = useCallback((index) => {
    const setup = now.current.setups[index]
    setSettings((s) => applySetup(s, setup))
    say(`Setup ${index + 1} · ${describeSetup(setup)}`)
  }, [setSettings, say])

  const store = useCallback((index) => {
    setSetups(storeSetup(index, toSetup(now.current.settings), now.current.setups))
    say(`Stored in ${index + 1}`)
    navigator.vibrate?.(12)
  }, [say])

  return { setups, notice: notice?.text ?? null, recall, store }
}
