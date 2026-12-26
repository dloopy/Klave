import { readFileSync } from 'node:fs'
import { act, fireEvent, render, renderHook } from '@testing-library/react'
import { HOLD_MS, createHold } from '../hooks/hold'
import { useAudition } from '../hooks/useAudition'
import { useListener } from '../hooks/useListener'
import { useRotary } from '../hooks/useRotary'
import { digitOf } from '../hooks/useShortcuts'
import { useStageScale, zoomAtFirst, zoomBetween } from '../hooks/useStageScale'
import { beatClock, useFrame } from '../components/scenes/frame'
import { DEFAULTS, loadSettings, saveSettings } from '../state/settings'
import html from '../../index.html?raw'
import vercel from '../../vercel.json'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('hold', () => {
  const make = () => {
    vi.useFakeTimers()
    const on = { onTap: vi.fn(), onHold: vi.fn(), onChange: vi.fn() }
    return { ...on, hold: createHold(on) }
  }

  it('let go soon it is a tap, kept down it is a hold, never both', () => {
    const { hold, onTap, onHold } = make()
    hold.begin()
    vi.advanceTimersByTime(HOLD_MS - 1)
    hold.end()
    vi.advanceTimersByTime(HOLD_MS)
    expect([onTap.mock.calls.length, onHold.mock.calls.length]).toEqual([1, 0])
    hold.begin()
    vi.advanceTimersByTime(HOLD_MS)
    hold.end()
    expect([onTap.mock.calls.length, onHold.mock.calls.length]).toEqual([1, 1])
  })

  it('switching to another window does not store anything', () => {
    const { hold, onTap, onHold, onChange } = make()
    hold.begin()
    fireEvent.blur(window)
    vi.advanceTimersByTime(HOLD_MS * 2)
    hold.end()
    expect(onHold).not.toHaveBeenCalled()
    expect(onTap).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(false)
  })

  it('the bar on the button fills in the time the hold takes', () => {
    const css = readFileSync('src/styles/device.css', 'utf8')
    expect(css).toContain(`transition: transform ${HOLD_MS / 1000}s linear`)
  })
})

describe('the wheel', () => {
  function Ring({ onStep }) {
    const ref = { current: null }
    useRotary(ref, { detent: 10, onStep })
    return <div data-testid="ring" ref={(el) => { ref.current = el }} />
  }
  const setUp = () => {
    const onStep = vi.fn()
    const { getByTestId } = render(<Ring onStep={onStep} />)
    return { onStep, ring: getByTestId('ring') }
  }
  const pointer = (type, pointerId, x, y) => Object.assign(new Event(type, { bubbles: true }), { pointerId, clientX: x, clientY: y, button: 0 })

  it('follows the finger that took hold of it and no other', () => {
    const { onStep, ring } = setUp()
    ring.dispatchEvent(pointer('pointerdown', 1, 100, 0))
    ring.dispatchEvent(pointer('pointerdown', 2, 0, 100))
    ring.dispatchEvent(pointer('pointermove', 2, -100, 0))
    expect(onStep).not.toHaveBeenCalled()
    ring.dispatchEvent(pointer('pointerup', 2, -100, 0))
    ring.dispatchEvent(pointer('pointermove', 1, 100, 100)) // 45 degrees
    expect(onStep).toHaveBeenCalledWith(4)
  })

  it('leaves zooming to the browser', () => {
    const { onStep, ring } = setUp()
    const pinch = new WheelEvent('wheel', { deltaY: -300, ctrlKey: true, cancelable: true })
    ring.dispatchEvent(pinch)
    expect(pinch.defaultPrevented).toBe(false)
    expect(onStep).not.toHaveBeenCalled()
    ring.dispatchEvent(new WheelEvent('wheel', { deltaY: -3, deltaMode: 1, cancelable: true })) // Firefox: lines
    ring.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }))
    expect(onStep.mock.calls.length).toBe(1)
  })
})

describe('the size of the device', () => {
  const view = { width: 1440, height: 800, outerWidth: 1440, outerHeight: 900, screen: 1440, ratio: 2, mouse: true }

  it('knows zooming from resizing', () => {
    const to = (change) => zoomBetween(view, { ...view, ...change })
    expect(to({ width: 960, height: 533, ratio: 3 })).toBeCloseTo(1.5) // Chrome
    expect(to({ width: 960, height: 533 })).toBeCloseTo(1.5) // Safari
    expect(to({ width: 960, height: 533, ratio: 3, outerWidth: 960, screen: 960 })).toBeCloseTo(1.5) // Firefox
    expect(to({ width: 960, outerWidth: 960 })).toBe(1) // a narrower window
    expect(to({ width: 1000 })).toBe(1) // a side panel
    expect(to({ width: 960, height: 533, ratio: 3, outerWidth: 960, screen: 1707 })).toBe(1) // a denser monitor
    expect(zoomBetween({ ...view, width: 400, height: 710, mouse: false }, { ...view, width: 320, height: 568, mouse: false })).toBe(1) // a phone settling its page
  })

  it('knows a page that opens already zoomed', () => {
    expect(zoomAtFirst(view)).toBe(1)
    expect(zoomAtFirst({ ...view, width: 960, height: 533 })).toBeCloseTo(1.5)
    expect(zoomAtFirst({ ...view, width: 1140 })).toBe(1) // beside a side panel
    expect(zoomAtFirst({ ...view, width: 960, mouse: false })).toBe(1)
  })

  it('zooming out and back leaves it as it was', () => {
    const look = (zoom) => {
      Object.entries({ innerWidth: 1440 / zoom, innerHeight: 800 / zoom, outerWidth: 1440, outerHeight: 900, devicePixelRatio: 2 * zoom })
        .forEach(([k, value]) => vi.stubGlobal(k, Math.round(value * 100) / 100))
    }
    look(1)
    const { result } = renderHook(() => useStageScale({ width: 400, height: 740 }))
    const before = result.current
    for (const zoom of [0.9, 0.8, 0.9, 1]) act(() => { look(zoom); window.dispatchEvent(new Event('resize')) })
    expect(result.current).toBeCloseTo(before, 2)
    act(() => { look(1.5); window.dispatchEvent(new Event('resize')) })
    expect(result.current * 1.5).toBeCloseTo(before * 1.5, 2) // half as large again to the eye
    vi.unstubAllGlobals()
  })
})

describe('digits', () => {
  it('go by the place of the key, so a French keyboard needs no Shift', () => {
    expect(digitOf({ code: 'Digit1', key: '&' })).toBe('1')
    expect(digitOf({ code: 'Numpad7', key: '7' })).toBe('7')
    expect(digitOf({ key: '4' })).toBe('4')
    expect(digitOf({ code: 'Numpad9', key: 'PageUp' })).toBeNull() // Num Lock off
    expect(digitOf({ code: 'Numpad2', key: 'ArrowDown' })).toBeNull()
    expect(digitOf({ code: 'KeyT', key: 't' })).toBeNull()
  })
})

describe('hearing a setting as it is made', () => {
  const setUp = () => {
    vi.useFakeTimers()
    const engine = { audition: vi.fn(), auditionGroove: vi.fn(), stopAudition: vi.fn() }
    const view = renderHook(({ s }) => useAudition(engine, s), { initialProps: { s: DEFAULTS } })
    const change = (patch) => { view.rerender({ s: { ...DEFAULTS, ...patch } }); vi.advanceTimersByTime(200) }
    return { engine, change }
  }

  it('plays nothing when the page opens', () => {
    const { engine } = setUp()
    vi.advanceTimersByTime(200)
    expect(engine.audition).not.toHaveBeenCalled()
  })

  it('a setup that brings a voice and a groove plays the drummer', () => {
    const { engine, change } = setUp()
    change({ voice: 'hat', groove: { id: 'rock', click: false } })
    expect(engine.auditionGroove).toHaveBeenCalledTimes(1)
    expect(engine.audition).not.toHaveBeenCalled()
  })

  it('a setup that takes the groove away stops the drummer and plays its voice', () => {
    const { engine, change } = setUp()
    change({ groove: { id: 'rock', click: false } })
    change({ voice: 'wood' })
    expect(engine.stopAudition).toHaveBeenCalled()
    expect(engine.audition).toHaveBeenCalledWith('down')
  })
})

describe('keeping a listener on the input', () => {
  function setUp(outcomes) {
    const made = []
    const create = (onLost) => {
      const listener = { onLost, start: () => outcomes[made.length - 1](), stop: vi.fn(), label: `input ${made.length + 1}` }
      made.push(listener)
      return listener
    }
    const view = renderHook((props) => useListener({ worklet: 'x', deviceId: null, inputs: null, create, onOpen: () => {}, ...props }), { initialProps: { on: true } })
    return { made, ...view }
  }
  const works = () => Promise.resolve()
  const fails = (name) => () => Promise.reject(Object.assign(new Error(name), { name }))

  it('opens again when the input is lost', async () => {
    const { made, result } = setUp([works, works])
    await act(async () => {})
    expect(result.current.status).toBe('listening')
    await act(async () => { made[0].onLost() })
    expect(made[0].stop).toHaveBeenCalled()
    expect(result.current).toMatchObject({ status: 'listening', listener: made[1] })
  })

  it('with no input there, tries again when the list of inputs changes', async () => {
    const { result, rerender } = setUp([fails('NotFoundError'), works])
    await act(async () => {})
    expect(result.current.status).toBe('missing')
    await act(async () => { rerender({ on: true, inputs: [{ deviceId: 'a' }] }) })
    expect(result.current.status).toBe('listening')
  })

  it('refused, it does not ask again by itself', async () => {
    const { made, result, rerender } = setUp([fails('NotAllowedError')])
    await act(async () => {})
    await act(async () => { rerender({ on: true, inputs: [{ deviceId: 'a' }] }) })
    expect(result.current.status).toBe('blocked')
    expect(made).toHaveLength(1)
  })
})

describe('drawing', () => {
  it('asks for no frames while nothing moves, and draws each change once', () => {
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame')
    const draw = vi.fn()
    const { rerender } = renderHook(({ moving }) => useFrame(draw, moving), { initialProps: { moving: false } })
    expect(draw).toHaveBeenCalledTimes(1)
    expect(raf).not.toHaveBeenCalled()
    rerender({ moving: true })
    expect(raf).toHaveBeenCalled()
  })

  it('previews nothing by itself for those who asked for less movement', async () => {
    vi.resetModules()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const still = await import('../components/scenes/frame')
    expect(still.beatClock({ position: () => ({ running: false }) }, 120).frac).toBe(0)
    expect(beatClock({ position: () => ({ running: true, frac: 0.4 }) }, 120)).toMatchObject({ live: true, frac: 0.4 })
    vi.unstubAllGlobals()
  })
})

describe('storage the browser refuses', () => {
  it('Klave opens with its defaults and carries on', () => {
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw new Error('SecurityError') })
    expect(loadSettings()).toEqual(DEFAULTS)
    expect(() => saveSettings(DEFAULTS)).not.toThrow()
  })
})

describe('the rules the page is served with', () => {
  it('allow the one script written into the page, by its hash', async () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
    expect(scripts).toHaveLength(1)
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scripts[0]))
    const policy = vercel.headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value
    expect(policy).toContain(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(hash)))}'`)
  })
})
