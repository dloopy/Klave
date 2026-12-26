import { act, render, screen, fireEvent } from '@testing-library/react'
import { Klave } from '../components/Klave'

const key = (name) => screen.getByRole('button', { name: new RegExp(`^${name}`) })

describe('Klave', () => {
  beforeEach(() => localStorage.clear())

  it('shows the device with its controls', () => {
    render(<Klave />)
    expect(screen.getByRole('heading', { name: 'klave' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tap tempo' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Tempo' })).toHaveAttribute('aria-valuenow', '120')
    expect(screen.getAllByRole('button', { name: /^Beat \d/ })).toHaveLength(4)
  })

  it('says who made it, with a link to danisosa.com', () => {
    render(<Klave />)
    const maker = screen.getByRole('link', { name: 'Daniel Sosa' })
    expect(maker).toHaveAttribute('href', 'https://www.danisosa.com/')
    expect(maker.parentElement).toHaveTextContent('Designed and built by Daniel Sosa')
    expect(maker.closest('.device')).toBeNull()
  })

  it('up and down turn the wheel', () => {
    render(<Klave />)
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    fireEvent.keyDown(window, { key: 'ArrowUp', shiftKey: true })
    expect(screen.getByRole('slider', { name: 'Tempo' })).toHaveAttribute('aria-valuenow', '131')
  })

  it('a light key hands the wheel to its setting, and takes it back', () => {
    render(<Klave />)
    fireEvent.click(key('Meter'))
    expect(key('Meter')).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(screen.getByRole('slider', { name: 'Meter' })).toHaveAttribute('aria-valuetext', '5/4')
    expect(screen.getAllByRole('button', { name: /^Beat \d/ })).toHaveLength(5)
    fireEvent.click(key('Meter'))
    expect(screen.getByRole('slider', { name: 'Tempo' })).toBeInTheDocument()
  })

  it('a dark key switches on with one press and off with the next', () => {
    render(<Klave />)
    expect(key('Climb')).toHaveAccessibleName('Climb, off')
    fireEvent.click(key('Climb'))
    expect(key('Climb')).toHaveAccessibleName('Climb, on')
    expect(screen.getByRole('slider', { name: 'Climb' })).toBeInTheDocument()
    fireEvent.click(key('Climb'))
    expect(key('Climb')).toHaveAccessibleName('Climb, off')
  })

  it('every setting of a key can be reached: by its name on the glass or with the arrows', () => {
    render(<Klave />)
    fireEvent.click(key('Climb'))
    expect(screen.getByRole('tab', { name: 'To' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: 'Step' }))
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(screen.getByRole('slider', { name: 'Climb' })).toHaveAttribute('aria-valuetext', '4 bpm')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: 'Every' })).toHaveAttribute('aria-selected', 'true')
  })

  it('a switched-on key pressed from the tempo screen shows its settings instead of switching off', () => {
    render(<Klave />)
    fireEvent.click(key('Gap'))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(key('Gap'))
    expect(key('Gap')).toHaveAccessibleName('Gap, on')
    expect(screen.getByRole('slider', { name: 'Gap' })).toBeInTheDocument()
  })

  it('Divide keeps its clicks, swing, mix and shift together', () => {
    render(<Klave />)
    fireEvent.click(key('Divide'))
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Clicks', 'Swing', 'Mix', 'Shift'])
  })

  it('Groove puts a drummer in place of the click', () => {
    render(<Klave />)
    fireEvent.click(key('Groove'))
    expect(screen.getByRole('slider', { name: 'Groove' })).toHaveAttribute('aria-valuetext', 'Click')
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(screen.getByRole('slider', { name: 'Groove' })).toHaveAttribute('aria-valuetext', 'Rock')
  })

  it('the tuner page stays up, and playing a tone carries on after leaving it', () => {
    vi.useFakeTimers()
    render(<Klave />)
    fireEvent.click(key('Tune'))
    act(() => { vi.advanceTimersByTime(20000) })
    expect(screen.getByRole('slider', { name: 'Tune' })).toBeInTheDocument() // no return to tempo by itself
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(screen.getByRole('slider', { name: 'Tune' })).toHaveAttribute('aria-valuetext', 'Tone')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(key('Tune')).toHaveAccessibleName('Tune, on')
    vi.useRealTimers()
  })

  it('a tuner left listening is switched off when its page is left', () => {
    render(<Klave />)
    fireEvent.click(key('Tune'))
    expect(key('Tune')).toHaveAccessibleName('Tune, on')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(key('Tune')).toHaveAccessibleName('Tune, off')
  })

  describe('setups', () => {
    const setup = (n) => screen.getByRole('button', { name: new RegExp(`^Setup ${n}`) })
    const tempo = () => screen.getByRole('slider', { name: 'Tempo' }).getAttribute('aria-valuenow')

    afterEach(() => vi.useRealTimers())

    it('a press recalls a setup and says which', () => {
      render(<Klave />)
      fireEvent.pointerDown(setup(2), { button: 0 })
      fireEvent.pointerUp(setup(2))
      expect(tempo()).toBe('96')
      expect(screen.getByRole('status')).toHaveTextContent('Funk groove')
      expect(screen.getByRole('status')).toHaveTextContent('Setup 2 · Funk · 96')
      expect(setup(2)).toHaveAccessibleName('Setup 2, in use')
    })

    it('holding stores the current settings, and they come back after a reload', () => {
      vi.useFakeTimers()
      const { unmount } = render(<Klave />)
      fireEvent.keyDown(window, { key: 'ArrowUp', shiftKey: true }) // 130
      fireEvent.pointerDown(setup(4), { button: 0 })
      act(() => { vi.advanceTimersByTime(700) })
      fireEvent.pointerUp(setup(4))
      expect(tempo()).toBe('130') // storing does not recall what was there before
      expect(screen.getByRole('status')).toHaveTextContent('Stored in 4')
      expect(setup(4)).toHaveAccessibleName('Setup 4, in use')
      unmount()

      render(<Klave />)
      fireEvent.pointerDown(setup(1), { button: 0 })
      fireEvent.pointerUp(setup(1))
      expect(tempo()).toBe('104')
      fireEvent.pointerDown(setup(4), { button: 0 })
      fireEvent.pointerUp(setup(4))
      expect(tempo()).toBe('130')
    })

    it('a press that slides off the button does nothing', () => {
      render(<Klave />)
      fireEvent.pointerDown(setup(3), { button: 0 })
      fireEvent.pointerLeave(setup(3))
      fireEvent.pointerUp(setup(3))
      expect(tempo()).toBe('120')
    })

    it('changing anything after a recall puts its lamp out', () => {
      render(<Klave />)
      fireEvent.pointerDown(setup(1), { button: 0 })
      fireEvent.pointerUp(setup(1))
      expect(setup(1)).toHaveAccessibleName('Setup 1, in use')
      fireEvent.keyDown(window, { key: 'ArrowUp' })
      expect(setup(1)).toHaveAccessibleName('Setup 1')
    })

    it('works from the keyboard: Shift and a number recalls, held it stores', () => {
      vi.useFakeTimers()
      render(<Klave />)
      fireEvent.keyDown(window, { code: 'Digit3', key: '#', shiftKey: true })
      fireEvent.keyUp(window, { code: 'Digit3', key: '#', shiftKey: true })
      expect(tempo()).toBe('132')
      fireEvent.keyDown(window, { key: 'ArrowDown' }) // 131
      fireEvent.keyDown(window, { code: 'Digit5', key: '%', shiftKey: true })
      act(() => { vi.advanceTimersByTime(700) })
      fireEvent.keyUp(window, { code: 'Digit5', key: '%', shiftKey: true })
      expect(tempo()).toBe('131')
      expect(setup(5)).toHaveAccessibleName('Setup 5, in use')
    })

    it('a focused button stores with Shift and Enter, for those who cannot hold', () => {
      render(<Klave />)
      fireEvent.keyDown(setup(2), { key: 'Enter', shiftKey: true })
      expect(setup(2)).toHaveAccessibleName('Setup 2, in use')
      expect(tempo()).toBe('120')
    })
  })

  it('Divide can move the click off the beat', () => {
    render(<Klave />)
    fireEvent.click(key('Divide'))
    fireEvent.click(screen.getByRole('tab', { name: 'Shift' }))
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(screen.getByRole('slider', { name: 'Divide' })).toHaveAttribute('aria-valuetext', 'The and')
    expect(screen.getByRole('status')).toHaveTextContent('click on the and')
  })

  it('tapping a bar of the gap cycle silences it', () => {
    render(<Klave />)
    fireEvent.click(key('Gap'))
    fireEvent.click(screen.getByRole('button', { name: /^Bar 1 of the cycle: with click/ }))
    expect(screen.getByRole('button', { name: /^Bar 1 of the cycle: silent/ })).toBeInTheDocument()
  })

  it('tapping a beat changes its level and is remembered', () => {
    const { unmount } = render(<Klave />)
    fireEvent.click(screen.getByRole('button', { name: /^Beat 2, normal/ }))
    expect(screen.getByRole('button', { name: /^Beat 2, accented/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Beat 2, accented/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Beat 2, silent/ }))
    expect(screen.getByRole('button', { name: /^Beat 2, a ghost note/ })).toBeInTheDocument()
    unmount()
    render(<Klave />)
    expect(screen.getByRole('button', { name: /^Beat 2, a ghost note/ })).toBeInTheDocument()
  })

  describe('the tap pad', () => {
    const pad = () => screen.getByRole('button', { name: 'Tap tempo' })
    const tempo = () => screen.getByRole('slider', { name: 'Tempo' }).getAttribute('aria-valuenow')
    const at = (event, timeStamp) => { Object.defineProperty(event, 'timeStamp', { value: timeStamp }); return event }
    const press = (type, time, init) => act(() => { pad().dispatchEvent(at(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }), time)) })

    it('goes by when it was touched, however late the page gets to it', () => {
      render(<Klave />)
      press('pointerdown', 1000)
      press('pointerdown', 1600)
      expect(tempo()).toBe('100')
    })

    it('counts the touch and not the click that follows it', () => {
      render(<Klave />)
      for (const time of [1000, 1600]) {
        press('pointerdown', time)
        press('click', time + 90, { detail: 1 })
      }
      expect(tempo()).toBe('100')
    })

    it('can be pressed by a screen reader, which sends only a click', () => {
      render(<Klave />)
      press('click', 1000, { detail: 0 })
      press('click', 1600, { detail: 0 })
      expect(tempo()).toBe('100')
    })
  })

  it('names on the glass belong to a list, and a page in use by the keyboard stays', () => {
    vi.useFakeTimers()
    render(<Klave />)
    fireEvent.click(key('Climb'))
    expect(screen.getByRole('tablist', { name: 'Climb settings' })).toContainElement(screen.getByRole('tab', { name: 'Step' }))
    act(() => screen.getByRole('tab', { name: 'Step' }).focus())
    act(() => { vi.advanceTimersByTime(20000) })
    expect(screen.getByRole('slider', { name: 'Climb' })).toBeInTheDocument()
    act(() => screen.getByRole('tab', { name: 'Step' }).blur())
    act(() => { vi.advanceTimersByTime(9000) })
    expect(screen.getByRole('slider', { name: 'Tempo' })).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('without a browser that can listen, the tuner says so and its lamp stays out', async () => {
    render(<Klave />)
    await act(async () => { fireEvent.click(key('Tune')) })
    expect(key('Tune')).toHaveAccessibleName('Tune, off')
    expect(screen.getByText('This browser cannot listen to an instrument')).toBeInTheDocument()
  })
})
