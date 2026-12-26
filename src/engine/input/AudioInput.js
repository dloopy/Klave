// The audio coming into Klave: a microphone, or an interface with a bass plugged into it.
// The tuner and Pocket both listen through this, so the input is opened once and shared.

import { claimInput } from '../audio/session'

// What a call would want switched on is wrong for music: echo cancelling, noise removal and automatic
// gain all smear, delay or reshape the notes. Two channels are asked for because an interface often
// puts the instrument on its second input.
const constraints = (deviceId) => ({
  audio: {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
  },
})

export function inputSupported() {
  return Boolean(globalThis.navigator?.mediaDevices?.getUserMedia && globalThis.AudioWorkletNode)
}

// The name of an input as a person would write it. Chrome adds the maker's number to it, and "Default - "
// before the one the system uses, which says nothing about what it is.
export const plainLabel = (label) => label
  .replace(/^default\s*[-–:]\s*/i, '')
  .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')

// Whether an input is a microphone or a cable, going by its name. Built-in and headset microphones
// say so; an interface is named after itself ("Scarlett 2i2", "USB Audio CODEC").
export function guessSource(label = '') {
  label = plainLabel(label)
  return !label || /mic|built-?in|internal|macbook|imac|iphone|ipad|airpods|headset|webcam|camera|default/i.test(label) ? 'mic' : 'line'
}

// How to treat an input: the way the player says, or, left on 'auto', the way its name suggests.
export const resolveSource = (chosen, label) => (chosen === 'auto' ? guessSource(label) : chosen)

// The audio inputs the browser knows of. Their names are only given once the player has allowed one.
export async function listInputs() {
  if (!globalThis.navigator?.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.label)
    .map((d) => ({ deviceId: d.deviceId, label: plainLabel(d.label) }))
}

const cancelled = () => new Error('cancelled')

// One device, open for as long as somebody listens to it. It owns its stream from the moment it is
// asked for: whatever happens in between, the stream is stopped when the last listener leaves.
class Connection {
  constructor(ctx, deviceId) {
    this.ctx = ctx
    this.deviceId = deviceId
    this.leases = new Set()
    this.closed = false
    this.fellBack = false // the chosen device was not there, and the system's own was opened instead
    this.stream = null
    this.source = null
    this.release = claimInput() // before asking: Safari refuses an input on a page that only plays
    this.opened = this._open()
    this.opened.catch(() => this.close())
  }

  async _open() {
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints(this.deviceId))
    } catch (error) {
      if (!this.deviceId || this.closed || !['OverconstrainedError', 'NotFoundError'].includes(error?.name)) throw error
      stream = await navigator.mediaDevices.getUserMedia(constraints(null))
      this.fellBack = true
    }
    this.stream = stream
    if (this.closed) {
      this._stop()
      throw cancelled()
    }
    this.source = this.ctx.createMediaStreamSource(stream)
    // Unplugged, or taken away by the browser. (Stopping a track ourselves does not say so.)
    stream.getAudioTracks()[0]?.addEventListener?.('ended', () => this.lose())
  }

  // Tell the listeners that the device has gone or changed, so they can open it afresh.
  lose() {
    if (this.closed) return
    const listeners = [...this.leases]
    this.close()
    listeners.forEach((lease) => lease.onLost?.())
  }

  close() {
    if (this.closed) return
    this.closed = true
    this._stop()
    this.release()
  }

  _stop() {
    this.source?.disconnect()
    this.stream?.getTracks().forEach((track) => track.stop())
  }
}

export class AudioInput {
  constructor(engine) {
    this.engine = engine
    this.connection = null
  }

  // Open an input, or join it if it is already open. Resolves to a lease:
  //   { source, label, latency, close() } — closing it twice is harmless.
  // `onLost` is called if the device goes away while it is held. Throws if the player refuses, there
  // is no input, or `signal` says nobody is waiting any more.
  async open(deviceId = null, { onLost, signal } = {}) {
    const ctx = this.engine.unlock()
    if (!ctx || !inputSupported()) throw new Error('unsupported')
    if (signal?.aborted) throw cancelled()
    if (!this.connection || this.connection.closed || this.connection.deviceId !== deviceId) {
      this.connection = new Connection(ctx, deviceId)
    }
    const connection = this.connection
    const lease = { onLost }
    const leave = () => {
      connection.leases.delete(lease)
      if (connection.leases.size === 0) connection.close()
    }
    connection.leases.add(lease)
    signal?.addEventListener('abort', leave, { once: true })
    try {
      await connection.opened
      if (signal?.aborted) throw cancelled()
    } catch (error) {
      leave()
      throw signal?.aborted ? cancelled() : error
    }
    const track = connection.stream.getAudioTracks()[0]
    return {
      source: connection.source,
      label: plainLabel(track?.label ?? ''),
      latency: track?.getSettings?.().latency ?? 0.012, // what the browser reports, in seconds
      close: leave,
    }
  }

  // The list of devices has changed. If the chosen one was missing and is back, move to it.
  devicesChanged(inputs) {
    const { connection } = this
    if (connection?.fellBack && !connection.closed && inputs.some((d) => d.deviceId === connection.deviceId)) connection.lose()
  }
}
