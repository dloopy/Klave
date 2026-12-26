// Listens to the input in the audio thread: the part the tuner and Pocket have in common.
// A listener is used once: start it, and stop it when it is no longer wanted, at any moment.
export class WorkletListener {
  // url, name: the worklet's file and the processor in it. onLost: the input has gone away.
  constructor(engine, input, { url, name, onLost }) {
    this.engine = engine
    this.input = input
    this.worklet = { url, name }
    this.onLost = onLost
    this.lease = null
    this.node = null
    this.left = new AbortController()
  }

  // Throws an Error whose message `problemOf` can explain, or 'cancelled' if stopped meanwhile.
  async start(deviceId) {
    const ctx = this.engine.unlock()
    if (!ctx?.audioWorklet) throw new Error('unsupported')
    const { signal } = this.left
    // The code first: there is no use in asking for the input if nothing can listen to it.
    try {
      await ctx.audioWorklet.addModule(this.worklet.url)
    } catch {
      throw new Error('unloaded')
    }
    this.lease = await this.input.open(deviceId, { signal, onLost: () => this.onLost?.() })
    this.node = new AudioWorkletNode(ctx, this.worklet.name, {
      numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'max', channelInterpretation: 'discrete',
    })
    this.node.port.onmessage = (e) => this._message(e.data)
    this.lease.source.connect(this.node)
  }

  // The name of the input being listened to, which may not be the one asked for.
  get label() {
    return this.lease?.label ?? ''
  }

  stop() {
    this.left.abort()
    if (this.node) {
      try { this.lease.source.disconnect(this.node) } catch { /* the input was already closed */ }
      // A processor lives until it says it is done, whether or not anything is connected to it.
      this.node.port.postMessage({ stop: true })
      this.node.port.close()
      this.node = null
    }
    this.lease?.close()
    this.lease = null
  }

  _message() {}
}

// What went wrong when a listener could not start:
//   'unsupported' | 'unloaded' | 'blocked' | 'missing' | null (nothing: it was stopped)
export function problemOf(error) {
  if (['unsupported', 'unloaded'].includes(error?.message)) return error.message
  if (error?.message === 'cancelled') return null
  return ['NotAllowedError', 'SecurityError'].includes(error?.name) ? 'blocked' : 'missing'
}

// Fetch a worklet's file ahead of time, so it is there when wanted: on a poor connection, or in a tab
// left open while a new version went online.
export function prefetchWorklet(url) {
  const later = globalThis.requestIdleCallback ?? ((fn) => setTimeout(fn, 1000))
  later(() => { globalThis.fetch?.(url).catch(() => { /* asked for again when it is needed */ }) })
}
