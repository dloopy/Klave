import { AudioInput, guessSource, plainLabel, resolveSource } from '../engine/input/AudioInput'
import { WorkletListener, problemOf } from '../engine/input/WorkletListener'
import { PocketListener } from '../engine/pocket/PocketListener'

const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const named = (name) => Object.assign(new Error(name), { name })

function fakeStream(label = 'Scarlett 2i2') {
  const track = new EventTarget()
  Object.assign(track, { label, live: true, stop() { this.live = false }, getSettings: () => ({ latency: 0.01 }) })
  return { track, getTracks: () => [track], getAudioTracks: () => [track] }
}

let asked      // every getUserMedia still to be answered, and what it asked for
let session
let nodes
let ctx
let engine
let input

beforeEach(() => {
  asked = []
  session = { type: 'auto' }
  nodes = []
  vi.stubGlobal('navigator', {
    audioSession: session,
    mediaDevices: { getUserMedia: (wanted) => { const d = deferred(); asked.push({ ...d, deviceId: wanted.audio.deviceId?.exact ?? null }); return d.promise } },
  })
  vi.stubGlobal('AudioWorkletNode', class {
    constructor() {
      this.sent = []
      this.port = { postMessage: (m) => this.sent.push(m), close: () => { this.closed = true } }
      nodes.push(this)
    }
  })
  ctx = {
    currentTime: 0, sampleRate: 48000,
    audioWorklet: { addModule: () => Promise.resolve() },
    createMediaStreamSource: (stream) => ({ stream, connect: vi.fn(), disconnect: vi.fn() }),
  }
  const starts = new Set()
  engine = {
    ctx, running: false, grid: [], unlock: () => ctx, outputLatency: () => 0.02,
    calibrationClicks: (n, gap) => Array.from({ length: n }, (_, i) => 0.25 + i * gap),
    stopCalibration: vi.fn(),
    onStart: (f) => { starts.add(f); return () => starts.delete(f) },
    begin() { this.running = true; starts.forEach((f) => f()) },
  }
  input = new AudioInput(engine)
})
afterEach(() => { input.connection?.close(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('the shared audio input', () => {
  it('is opened once for two listeners, and closed when the last one leaves', async () => {
    const both = [input.open('a'), input.open('a')]
    expect(asked).toHaveLength(1)
    const stream = fakeStream()
    asked[0].resolve(stream)
    const [one, two] = await Promise.all(both)
    expect(one.label).toBe('Scarlett 2i2')
    one.close()
    one.close()
    expect(stream.track.live).toBe(true)
    two.close()
    expect(stream.track.live).toBe(false)
  })

  it('lets go of an input that was allowed after nobody wanted it any more', async () => {
    const left = new AbortController()
    const opening = input.open('a', { signal: left.signal })
    left.abort()
    const stream = fakeStream()
    asked[0].resolve(stream)
    await expect(opening).rejects.toThrow('cancelled')
    expect(stream.track.live).toBe(false)
  })

  it('changing input while the first is still opening leaves only the second open', async () => {
    const left = new AbortController()
    const first = input.open('a', { signal: left.signal }).catch(() => null)
    left.abort()
    const second = input.open('b')
    const [a, b] = [fakeStream('A'), fakeStream('B')]
    asked[1].resolve(b)
    asked[0].resolve(a)
    await first
    expect((await second).label).toBe('B')
    expect([a.track.live, b.track.live]).toEqual([false, true])
  })

  it('uses the system input while the chosen one is missing, and moves back when it returns', async () => {
    const onLost = vi.fn()
    const opening = input.open('gone', { onLost })
    asked[0].reject(named('OverconstrainedError'))
    await settle()
    expect(asked[1].deviceId).toBeNull()
    asked[1].resolve(fakeStream('Default - MacBook Pro Microphone'))
    expect((await opening).label).toBe('MacBook Pro Microphone')
    input.devicesChanged([{ deviceId: 'other' }])
    expect(onLost).not.toHaveBeenCalled()
    input.devicesChanged([{ deviceId: 'gone' }])
    expect(onLost).toHaveBeenCalledTimes(1)
  })

  it('says when the input is unplugged, and opens afresh afterwards', async () => {
    const onLost = vi.fn()
    const opening = input.open('a', { onLost })
    const stream = fakeStream()
    asked[0].resolve(stream)
    await opening
    stream.track.dispatchEvent(new Event('ended'))
    expect(onLost).toHaveBeenCalledTimes(1)
    input.open('a')
    expect(asked).toHaveLength(2)
  })

  it('a refusal is not remembered: the next try asks again', async () => {
    const refused = input.open()
    asked[0].reject(named('NotAllowedError'))
    await expect(refused).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(session.type).toBe('playback')
    input.open()
    expect(asked).toHaveLength(2)
  })

  it('tells a cable from a microphone by its name', () => {
    expect(guessSource('Default - Scarlett 2i2 USB')).toBe('line')
    expect(guessSource('Default - MacBook Pro Microphone')).toBe('mic')
    expect(guessSource('')).toBe('mic') // nothing known: the kind that has to allow for the click
    expect(resolveSource('line', 'Built-in Microphone')).toBe('line')
    expect(plainLabel('USB Audio CODEC (08bb:2902)')).toBe('USB Audio CODEC')
  })
})

describe('a listener on the input', () => {
  const make = (options) => new WorkletListener(engine, input, { url: 'x.js', name: 'x', ...options })

  it('does not ask for the input when its own code cannot be loaded', async () => {
    ctx.audioWorklet.addModule = () => Promise.reject(new Error('404'))
    const problem = await make().start(null).catch(problemOf)
    expect(problem).toBe('unloaded')
    expect(asked).toHaveLength(0)
  })

  it('ends its processor when stopped', async () => {
    const listener = make()
    const started = listener.start(null)
    await settle()
    asked[0].resolve(fakeStream())
    await started
    listener.stop()
    expect(nodes[0].sent).toContainEqual({ stop: true })
    expect(nodes[0].closed).toBe(true)
  })

  it('stopped while the player is being asked, it never starts and holds nothing', async () => {
    const listener = make()
    const started = listener.start(null)
    await settle()
    listener.stop()
    const stream = fakeStream()
    asked[0].resolve(stream)
    expect(await started.catch(problemOf)).toBeNull()
    expect(nodes).toHaveLength(0)
    expect(stream.track.live).toBe(false)
  })

  it('knows a refusal from an input that is not there', () => {
    expect(problemOf(named('NotAllowedError'))).toBe('blocked')
    expect(problemOf(named('NotFoundError'))).toBe('missing')
    expect(problemOf(named('NotReadableError'))).toBe('missing')
    expect(problemOf(new Error('unsupported'))).toBe('unsupported')
  })
})

describe('measuring the delay', () => {
  async function listening() {
    const pocket = new PocketListener(engine, input, { onNote: vi.fn() })
    const started = pocket.start(null)
    await settle()
    asked[0].resolve(fakeStream())
    await started
    vi.useFakeTimers()
    return pocket
  }
  const hear = (pocket, time) => pocket._message({ type: 'note', time })

  it('starts from what the browser reports', async () => {
    expect((await listening()).estimateMs).toBe(30)
  })

  it('is the median of the clicks heard', async () => {
    const pocket = await listening()
    const result = pocket.calibrate()
    for (let i = 0; i < 8; i++) hear(pocket, 0.25 + i * 0.3 + (i === 3 ? 0.2 : 0.052))
    await vi.runAllTimersAsync()
    expect(await result).toBe(52)
  })

  it('says so when the clicks were not heard', async () => {
    const pocket = await listening()
    const result = pocket.calibrate()
    hear(pocket, 0.3)
    await vi.runAllTimersAsync()
    expect(await result).toBeNull()
  })

  it('interrupted, by the metronome or by leaving, it claims nothing', async () => {
    const pocket = await listening()
    const first = pocket.calibrate()
    engine.begin()
    expect(await first).toBeUndefined()
    engine.running = false
    const second = pocket.calibrate()
    pocket.stop()
    expect(await second).toBeUndefined()
    expect(engine.stopCalibration).toHaveBeenCalled()
  })
})
