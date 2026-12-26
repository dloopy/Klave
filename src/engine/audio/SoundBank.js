// Every sound Klave can make: the voices of the click and the drums of the kit, rendered once.
// A worker renders them, starting before the first press, so the page that schedules the click never
// has to. A sound that is wanted before the worker has got to it is rendered on the spot.
import { DRUM_NAMES, renderDrum } from '../drums'
import { VOICES, renderVoice } from '../voices'

const LIKELY_RATE = 48000 // what most devices run at; known for certain only once the audio is open
const ALL = [...VOICES.map(({ id }) => ({ type: 'voice', id })), ...DRUM_NAMES.map((id) => ({ type: 'drum', id }))]
const keyOf = (type, id) => `${type}:${id}`

export class SoundBank {
  constructor() {
    this.ctx = null
    this.sampleRate = LIKELY_RATE
    this.rendered = new Map() // key → { [name]: { data, lead } }, at `sampleRate`
    this.ready = new Map()    // key → { [name]: { buffer, lead } }, for `ctx`
    this.worker = null
  }

  // Start rendering whatever is missing, these first: [{ type, id }].
  prepare(first = []) {
    if (this.worker || typeof Worker === 'undefined') return
    const missing = [...first, ...ALL.filter((a) => !first.some((b) => a.type === b.type && a.id === b.id))]
      .filter(({ type, id }) => !this.rendered.has(keyOf(type, id)))
    if (missing.length === 0) return
    try {
      this.worker = new Worker(new URL('./render.worker.js', import.meta.url), { type: 'module' })
    } catch {
      return
    }
    this.worker.onmessage = ({ data }) => {
      if (data) this.rendered.set(keyOf(data.type, data.id), data.set)
      else this._rest()
    }
    this.worker.onerror = () => this._rest()
    this.worker.postMessage({ sampleRate: this.sampleRate, list: missing })
  }

  // The audio is open: make buffers for this device, and start again if it runs at another rate.
  open(ctx, first) {
    this.ctx = ctx
    this.ready.clear()
    if (ctx.sampleRate !== this.sampleRate) {
      this._rest()
      this.rendered.clear()
      this.sampleRate = ctx.sampleRate
    }
    this.prepare(first)
  }

  close() {
    this._rest()
    this.ctx = null
    this.ready.clear()
  }

  voice(id) { return this._get('voice', id) }
  drum(name) { return this._get('drum', name) }

  _get(type, id) {
    const key = keyOf(type, id)
    if (!this.ready.has(key)) {
      if (!this.rendered.has(key)) this.rendered.set(key, type === 'drum' ? renderDrum(id, this.sampleRate) : renderVoice(id, this.sampleRate))
      const set = {}
      for (const [name, { data, lead }] of Object.entries(this.rendered.get(key))) {
        const buffer = this.ctx.createBuffer(1, data.length, this.sampleRate)
        buffer.copyToChannel(data, 0)
        set[name] = { buffer, lead }
      }
      this.ready.set(key, set)
    }
    return this.ready.get(key)
  }

  _rest() {
    this.worker?.terminate()
    this.worker = null
  }
}
