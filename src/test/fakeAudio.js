// A stand-in for the browser's audio: time only moves when the test moves it. It keeps a list of every
// sound handed to it, and it really follows what is asked of a gain, so a test can tell what is heard.

// An audio parameter that remembers its automation. `at(t)` is its value at time t.
export function fakeParam(initial, clock) {
  let events = [{ type: 'set', time: -Infinity, value: initial }]
  const add = (event) => { events.push(event); events.sort((a, b) => a.time - b.time) }
  const at = (t) => {
    let value = initial
    let since = -Infinity
    let target = null
    const settle = (time) => (target ? target.value + (value - target.value) * Math.exp(-(time - since) / target.tau) : value)
    for (const event of events) {
      if (event.type === 'ramp') {
        if (event.time > t) return since === -Infinity ? value : value + (event.value - value) * ((t - since) / (event.time - since))
        value = event.value
        target = null
      } else {
        if (event.time > t) break
        value = event.type === 'target' ? settle(event.time) : event.value
        target = event.type === 'target' ? { value: event.value, tau: event.tau } : null
      }
      since = event.time
    }
    return settle(t)
  }
  return {
    at,
    get value() { return at(clock.currentTime) },
    set value(v) { add({ type: 'set', time: clock.currentTime, value: v }) },
    setValueAtTime(value, time) { add({ type: 'set', time, value }) },
    linearRampToValueAtTime(value, time) { add({ type: 'ramp', time, value }) },
    setTargetAtTime(value, time, tau) { add({ type: 'target', time, value, tau }) },
    cancelScheduledValues(time) { events = events.filter((e) => e.time < time) },
  }
}

export function fakeAudio({ sampleRate = 8000 } = {}) {
  const played = []
  const ctx = {
    currentTime: 0, sampleRate, state: 'running', outputLatency: 0, destination: {}, played, resumed: 0,
    resume() { ctx.resumed += 1; return Promise.resolve() },
    close() {},
  }
  const node = () => ({
    connect() {}, disconnect() {}, start() {}, stop() {}, setPeriodicWave() {},
    gain: fakeParam(1, ctx), frequency: fakeParam(440, ctx), detune: fakeParam(0, ctx), Q: fakeParam(1, ctx),
  })
  Object.assign(ctx, {
    createGain: node, createOscillator: node, createBiquadFilter: node, createWaveShaper: node,
    createMediaStreamSource: node,
    createPeriodicWave: () => ({}),
    createBuffer: (_, length, rate) => ({ length, duration: length / rate, copyToChannel() {} }),
    createBufferSource: () => {
      const source = { ...node(), buffer: null }
      source.connect = (gain) => { source.out = gain }
      source.start = (at, offset = 0) => {
        source.record = { at, offset, stopped: false, stoppedAt: Infinity, length: source.buffer.length, buffer: source.buffer, gain: source.out }
        played.push(source.record)
      }
      source.stop = (at = ctx.currentTime) => { source.record.stopped = true; source.record.stoppedAt = at }
      return source
    },
  })
  globalThis.AudioContext = function AudioContext() { return ctx }
  return ctx
}
