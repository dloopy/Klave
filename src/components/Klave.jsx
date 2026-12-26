import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { activeGroove } from '../engine/grooves'
import { SHIFTS, TONE_NOTES, getMeter, nextLevel, tapTempo } from '../engine/music'
import { getVoice } from '../engine/voices'
import { useAudition } from '../hooks/useAudition'
import { useEngine } from '../hooks/useEngine'
import { useInput } from '../hooks/useInput'
import { usePocket } from '../hooks/usePocket'
import { useSettled } from '../hooks/useSettled'
import { useSetups } from '../hooks/useSetups'
import { useShortcuts } from '../hooks/useShortcuts'
import { useStageScale } from '../hooks/useStageScale'
import { useTuner } from '../hooks/useTuner'
import { KEYS, TEMPO, fieldRange, getKey, stepField } from '../state/params'
import { FINISHES, LIMITS, accentsFor, loadSettings, saveSettings, setAccent, toggleGapBar } from '../state/settings'
import { SETUP_COUNT, matchesSetup } from '../state/setups'
import { KeyCap, SetupRow, TapPad } from './Controls'
import { Screen } from './Screen'
import { Wheel } from './Wheel'

const SIZE = { width: 400, height: 740 }
const RETURN_MS = 8000   // an untouched setting hands the wheel back to tempo
const MESSAGE_MS = 5000  // how long the result of a calibration stays on the glass
const LISTENING = ['starting', 'listening', 'calibrating']

export function Klave() {
  const [settings, setSettings] = useState(() => loadSettings())
  const [focus, setFocus] = useState(null) // null = tempo, else { key, field }
  const [pocketMessage, setPocketMessage] = useState(null)
  const scale = useStageScale(SIZE)
  const wheelRef = useRef(null)
  const taps = useRef([])
  const returnTimer = useRef(0)

  const config = useMemo(
    () => ({ ...settings, meter: getMeter(settings.meter), accents: accentsFor(settings) }),
    [settings],
  )
  const { engine, transport, toggle, follow, hasTake } = useEngine(config)
  const { setups, notice, recall, store } = useSetups(settings, setSettings)
  useAudition(engine, settings)

  // The audio input is shared by Pocket and the tuner. The browser only names its inputs once one has
  // been allowed, so the list is read again whenever one opens.
  const { input, inputs, refresh: onOpen } = useInput(engine)
  const { deviceId } = settings.input
  const pocketMeter = usePocket(engine, input, {
    on: settings.pocket.on, deviceId, inputs, onOpen,
    source: settings.pocket.source, voice: settings.voice, latencyMs: settings.pocket.latency,
  })
  // The tuner listens only while its page shows a needle or a strobe; set to play a tone, it sounds instead.
  const sounding = settings.tune.on && settings.tune.mode === 'tone'
  const tuner = useTuner(engine, input, { on: settings.tune.on && !sounding, deviceId, inputs, onOpen })
  const pocket = { ...pocketMeter, message: pocketMessage }

  // What the settings table needs to know that is not a setting (see params.js).
  const opened = pocketMeter.label || tuner.label
  const delay = pocketMeter.estimate
  const runtime = useMemo(() => ({ inputs, opened, delay }), [inputs, opened, delay])

  // A lamp that stands for listening is only lit while the input is really open.
  const isLit = (key) => {
    if (!key.isOn?.(settings)) return false
    if (key.id === 'pocket') return LISTENING.includes(pocketMeter.status)
    if (key.id === 'tune') return sounding || LISTENING.includes(tuner.status)
    return true
  }

  useEffect(() => { saveSettings(settings) }, [settings])
  useEffect(() => {
    document.documentElement.dataset.finish = settings.finish
    // The browser's own bars take the colour of the backdrop.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', settings.finish === 'black' ? '#151617' : '#cfd1d4')
  }, [settings.finish])

  const field = focus ? getKey(focus.key).fields[focus.field] : TEMPO
  // The handlers below are stable; they read whatever is current through this.
  const now = useRef({})
  now.current = { settings, focus, field, runtime }

  // ── The wheel goes back to tempo when a setting is left alone ──────────────
  // Pocket and the tuner are watched, not set, so their pages stay until they are closed. A page also
  // stays while the keyboard is on something in it, which would otherwise vanish under the player.
  // (A finger leaves the focus behind too, but not visibly.)
  const armReturn = useCallback(() => {
    clearTimeout(returnTimer.current)
    const open = now.current.focus
    if (open && getKey(open.key).sticky) return
    returnTimer.current = setTimeout(() => {
      if (document.activeElement?.closest('.screen :focus-visible')) armReturn()
      else setFocus(null)
    }, RETURN_MS)
  }, [])
  useEffect(() => {
    if (focus) armReturn()
    else clearTimeout(returnTimer.current)
    return () => clearTimeout(returnTimer.current)
  }, [focus, armReturn])

  const turn = useCallback((steps) => {
    armReturn()
    setSettings((s) => stepField(s, now.current.field, steps, now.current.runtime))
  }, [armReturn])

  // A light key opens its setting, and closes it when pressed again. A dark key switches its feature
  // on and opens its settings; pressed again while they show, it switches the feature off.
  const pressKey = useCallback((id) => {
    engine.unlock()
    const key = getKey(id)
    const open = now.current.focus?.key === id
    if (!key.isOn) {
      setFocus(open ? null : { key: id, field: 0 })
    } else if (!key.isOn(now.current.settings)) {
      setSettings((s) => key.setOn(s, true))
      setFocus({ key: id, field: 0 })
    } else if (open) {
      setSettings((s) => key.setOn(s, false))
      setFocus(null)
    } else {
      setFocus({ key: id, field: 0 })
    }
  }, [engine])

  const recallSetup = useCallback((index) => {
    recall(index)
    setFocus(null)
  }, [recall])

  const selectField = useCallback((index) => {
    armReturn()
    setFocus((f) => (f ? { ...f, field: index } : f))
  }, [armReturn])

  // `at` is when the finger came down, on the page's clock. The first touch also opens the audio, which
  // can take a moment, and that moment is not part of the tempo.
  const tap = useCallback((at) => {
    taps.current = [...taps.current, at].slice(-8)
    engine.unlock()
    const bpm = tapTempo(taps.current)
    setFocus(null)
    if (bpm) setSettings((s) => ({ ...s, bpm }))
  }, [engine])

  const tapBeat = useCallback((beat) => {
    armReturn()
    setSettings((s) => setAccent(s, beat, nextLevel(accentsFor(s)[beat])))
  }, [armReturn])

  const tapGapBar = useCallback((index) => {
    armReturn()
    setSettings((s) => toggleGapBar(s, index))
  }, [armReturn])

  const calibrate = useCallback(async () => {
    const ms = await pocketMeter.calibrate()
    if (ms === undefined) return // interrupted: nothing was measured, and nothing went wrong
    if (ms === null) {
      setPocketMessage({ word: 'Again', note: 'Could not hear the clicks: turn up, or hold a headphone to the microphone' })
      return
    }
    const [min, max] = LIMITS.latency
    const latency = Math.min(max, Math.max(min, ms))
    setSettings((s) => ({ ...s, pocket: { ...s.pocket, latency } }))
    setPocketMessage({ word: 'Set', note: `Measured a delay of ${latency} ms. Calibrate again if you change speakers` })
  }, [pocketMeter.calibrate])
  useEffect(() => {
    if (!pocketMessage) return undefined
    const id = setTimeout(() => setPocketMessage(null), MESSAGE_MS)
    return () => clearTimeout(id)
  }, [pocketMessage])

  // A tuner left listening while its page is away would hold the input open for nothing, so leaving
  // the page switches it off. Playing a tone is different: that is meant to go on under the click.
  useEffect(() => {
    if (focus?.key === 'tune') return
    setSettings((s) => (s.tune.on && s.tune.mode !== 'tone' ? { ...s, tune: { ...s.tune, on: false } } : s))
  }, [focus])

  // A fresh run starts with a clean pocket meter. Playing a take back is not a fresh run.
  const clearPocket = pocketMeter.clear
  useEffect(() => {
    if (transport.running && !transport.replaying) clearPocket()
  }, [transport.running, transport.replaying, clearPocket])

  // Listen back: the last bars again, the player's own playing laid over the click.
  const listenBack = useCallback(async () => {
    if (await pocketMeter.listen()) follow()
  }, [pocketMeter.listen, follow])

  useShortcuts({
    toggle, tap, pressKey, recall: recallSetup, store,
    turn: (steps) => { wheelRef.current?.nudge(steps); turn(steps) },
    coarse: () => field.coarse ?? 1,
    nextField: (by) => {
      if (!focus) return false
      const count = getKey(focus.key).fields.length
      selectField((focus.field + by + count) % count)
      return true
    },
    close: () => setFocus(null),
  })

  const shown = focus ? field.show(settings, runtime) : null
  const valueText = shown ? [shown.value, shown.unit].filter(Boolean).join(' ') : `${settings.bpm} beats per minute`
  const range = fieldRange(field, settings, runtime)
  const groove = activeGroove(settings.groove.id, settings.meter)
  // Read out by screen readers when it changes. The tempo waits for the wheel to come to rest, or every
  // step of it would be read.
  const restingBpm = useSettled(settings.bpm, 700)
  const summary = [
    `${restingBpm} beats per minute`, settings.meter, groove ? `${groove.label} groove` : getVoice(settings.voice).label,
    settings.shift > 0 && !groove && `click on ${SHIFTS[settings.shift].name.toLowerCase()}`,
    transport.replaying ? 'playing back' : transport.running ? 'running' : 'stopped',
    sounding && `tone ${TONE_NOTES[settings.tune.tone]}`,
    notice,
  ].filter(Boolean).join(', ')
  const activeSetup = setups.findIndex((setup) => matchesSetup(settings, setup))

  return (
    <main className="stage">
      <div className="fit" style={{ width: SIZE.width * scale, height: SIZE.height * scale }}>
        <div className="device" style={{ transform: `scale(${scale})` }}>
          <header className="brand">
            <h1 className="wordmark">klave</h1>
            <span className="pilot" data-on={transport.running} aria-hidden="true" />
            <p className="model">Bass metronome</p>
          </header>

          <Screen
            settings={settings} transport={transport} focus={focus} engine={engine} runtime={runtime}
            pocket={pocket} tuner={tuner} notice={notice} hasTake={hasTake}
            onBeatTap={tapBeat} onField={selectField} onGapBar={tapGapBar} onCalibrate={calibrate}
            onListen={listenBack} onStop={toggle}
          />
          <p className="sr-only" role="status">{summary}</p>

          <SetupRow count={SETUP_COUNT} activeIndex={activeSetup} onRecall={recallSetup} onStore={store} />

          <div className="keys" role="group" aria-label="Settings">
            {KEYS.map((key) => (
              <KeyCap
                key={key.id} label={key.label} selected={focus?.key === key.id}
                tone={key.isOn ? 'dark' : 'light'} hasLamp={Boolean(key.isOn)}
                lit={isLit(key)}
                onPress={() => pressKey(key.id)}
              />
            ))}
          </div>

          <Wheel
            ref={wheelRef} engine={engine} field={field} range={range} value={field.read(settings, runtime)} valueText={valueText}
            label={focus ? getKey(focus.key).label : 'Tempo'} running={transport.running}
            onStep={turn} onToggle={toggle}
          />
          <TapPad onTap={tap} />
        </div>
      </div>

      <footer className="caption">
        <p className="caption-keys" aria-label="Keyboard shortcuts">
          <kbd>space</kbd> start <kbd>T</kbd> tap <kbd>↑ ↓</kbd> wheel <kbd>1 – 0</kbd> keys <kbd>← →</kbd> next setting <kbd>⇧ 1 – 5</kbd> setups
        </p>
        <p className="maker">
          Designed and built by <a href="https://www.danisosa.com/">Daniel Sosa</a>
        </p>
        <div className="finishes" role="group" aria-label="Finish">
          {FINISHES.map((finish) => (
            <button
              key={finish} type="button" className="finish" data-finish-swatch={finish}
              aria-label={`${finish} finish`} aria-pressed={settings.finish === finish}
              onClick={() => setSettings((s) => ({ ...s, finish }))}
              onPointerUp={(e) => e.currentTarget.blur()}
            />
          ))}
        </div>
      </footer>
    </main>
  )
}
