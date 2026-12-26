import { createClock } from '../engine/audio/clock'
import { limiterCurve } from '../engine/audio/Player'
import { claimInput, claimPlayback } from '../engine/audio/session'
import { SoundBank } from '../engine/audio/SoundBank'
import { fakeAudio } from './fakeAudio'

// A worker the test answers for.
function fakeWorker() {
  const made = []
  vi.stubGlobal('Worker', class {
    constructor() { this.sent = []; this.terminated = false; made.push(this) }
    postMessage(message) { this.sent.push(message) }
    terminate() { this.terminated = true }
  })
  return made
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('the clock that wakes the scheduler', () => {
  it('runs from the first moment, before the worker has arrived', () => {
    vi.useFakeTimers()
    fakeWorker()
    const tick = vi.fn()
    createClock(tick).start()
    vi.advanceTimersByTime(1000)
    expect(tick.mock.calls.length).toBeGreaterThanOrEqual(39)
  })

  it('hands over to the worker once it is heard from, and does not tick twice', () => {
    vi.useFakeTimers()
    const [worker] = fakeWorkerWithClock()
    worker.clock.start()
    worker.answer()
    worker.tick.mockClear()
    vi.advanceTimersByTime(1000)
    expect(worker.tick).not.toHaveBeenCalled() // the page's timer has gone quiet
    worker.answer()
    expect(worker.tick).toHaveBeenCalledTimes(1)
  })

  it('uses one worker for every run, and ignores it between runs', () => {
    vi.useFakeTimers()
    const [w] = fakeWorkerWithClock()
    w.clock.start(); w.clock.stop(); w.clock.start(); w.clock.stop()
    expect(w.made).toHaveLength(1)
    w.tick.mockClear()
    w.answer()
    vi.advanceTimersByTime(200)
    expect(w.tick).not.toHaveBeenCalled()
  })

  it('carries on by itself if the worker fails', () => {
    vi.useFakeTimers()
    const [w] = fakeWorkerWithClock()
    w.clock.start()
    w.answer()
    w.made[0].onerror()
    w.tick.mockClear()
    vi.advanceTimersByTime(100)
    expect(w.tick.mock.calls.length).toBeGreaterThanOrEqual(3)
  })
})

function fakeWorkerWithClock() {
  const made = fakeWorker()
  const tick = vi.fn()
  const clock = createClock(tick)
  return [{ made, tick, clock, answer: () => made[0].onmessage({ data: 0 }) }]
}

describe('the limiter', () => {
  const curve = limiterCurve()
  const at = (x) => { // as a shaper reads it: scaled into ±1, straight lines between the points
    const pos = ((x / 4 + 1) / 2) * (curve.length - 1)
    const i = Math.min(curve.length - 2, Math.floor(pos))
    return curve[i] + (curve[i + 1] - curve[i]) * (pos - i)
  }
  it('leaves everything below the knee alone', () => {
    for (const x of [-0.8, -0.3, 0, 0.123, 0.5, 0.81]) expect(at(x)).toBeCloseTo(x, 5)
  })
  it('bends a full kit instead of cutting it off, and never passes 1', () => {
    expect(at(1.2)).toBeGreaterThan(at(1.0) + 0.01)
    expect(at(1.4)).toBeGreaterThan(at(1.2))
    for (const x of [1, 2, 3, 4, -4]) expect(Math.abs(at(x))).toBeLessThanOrEqual(1)
  })
})

describe('the audio session', () => {
  it('allows an input before one is asked for, and goes back when the last is returned', () => {
    vi.stubGlobal('navigator', { audioSession: { type: 'auto' } })
    claimPlayback()
    expect(navigator.audioSession.type).toBe('playback')
    const first = claimInput()
    const second = claimInput()
    claimPlayback() // opening the audio meanwhile must not take it away
    expect(navigator.audioSession.type).toBe('play-and-record')
    first(); first()
    expect(navigator.audioSession.type).toBe('play-and-record')
    second()
    expect(navigator.audioSession.type).toBe('playback')
  })
})

describe('the sound bank', () => {
  const answer = (worker, type, id) => worker.onmessage({ data: { type, id, set: { down: { data: new Float32Array(4), lead: 0 } } } })

  it('renders in a worker, what is wanted first, before the audio is open', () => {
    const made = fakeWorker()
    const bank = new SoundBank()
    bank.prepare([{ type: 'drum', id: 'kick' }])
    expect(made[0].sent[0].sampleRate).toBe(48000)
    expect(made[0].sent[0].list[0]).toEqual({ type: 'drum', id: 'kick' })
    expect(made[0].sent[0].list.filter((s) => s.id === 'kick' && s.type === 'drum')).toHaveLength(1)
    answer(made[0], 'voice', 'click')
    bank.open(fakeAudio({ sampleRate: 48000 }))
    expect(bank.voice('click').down.buffer.length).toBe(4) // the worker's, not rendered again
    expect(made).toHaveLength(1)
  })

  it('starts again when the device runs at another rate', () => {
    const made = fakeWorker()
    const bank = new SoundBank()
    bank.prepare()
    answer(made[0], 'voice', 'click')
    bank.open(fakeAudio({ sampleRate: 44100 }))
    expect(made[0].terminated).toBe(true)
    expect(made[1].sent[0].sampleRate).toBe(44100)
    expect(bank.voice('click').down.buffer.length).toBeGreaterThan(4)
  })

  it('renders on the spot what the worker has not got to', () => {
    fakeWorker()
    const bank = new SoundBank()
    bank.open(fakeAudio())
    expect(Object.keys(bank.drum('kick'))).toEqual(['hard', 'medium', 'soft'])
  })
})
