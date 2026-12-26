// Hands sounds to the audio device and looks after them until they have died away: how loud, what cuts
// off what, and how they are silenced. Everything goes: sound → level → limiter → out.
//
// Sounds must be handed over in the order they are heard. That is what lets one cut off the one before.
const CHOKE_SEC = 0.004    // how fast a ringing sound is faded when the next one of its group arrives
const FADE_SEC = 0.012     // …and when everything is silenced (a time constant)
const LIMIT_KNEE = 0.82    // the output is untouched below this level
const LIMIT_RANGE = 4      // the loudest the limiter is drawn for: a full kit with the click on top peaks near 2

// A squared curve tracks how loud it sounds.
const gainOf = (percent) => (percent / 100) ** 2

// The safety net on the output: a straight line up to the knee, then a smooth bend that never passes 1.
// A shaper cuts its input off flat at ±1, so what goes in is scaled down by LIMIT_RANGE first, and the
// curve is drawn over that wider range.
export function limiterCurve(size = 8193) {
  const curve = new Float32Array(size)
  const room = 1 - LIMIT_KNEE
  for (let i = 0; i < size; i++) {
    const x = ((i / (size - 1)) * 2 - 1) * LIMIT_RANGE
    const a = Math.abs(x)
    curve[i] = a <= LIMIT_KNEE ? x : Math.sign(x) * (LIMIT_KNEE + room * Math.tanh((a - LIMIT_KNEE) / room))
  }
  return curve
}

export class Player {
  constructor(ctx, level = 100) {
    this.ctx = ctx
    this.items = []          // every sound handed over that may still be sounding
    this.ringing = new Map() // choke group → the last sound of that group
    this.output = ctx.createGain()
    this.output.gain.value = gainOf(level) // there from the start: the first sound may be 20 ms away
    const room = ctx.createGain()
    room.gain.value = 1 / LIMIT_RANGE
    const limiter = ctx.createWaveShaper()
    limiter.curve = limiterCurve()
    limiter.oversample = '2x'
    this.output.connect(room)
    room.connect(limiter)
    limiter.connect(ctx.destination)
  }

  setLevel(percent) {
    this.output.gain.setTargetAtTime(gainOf(percent), this.ctx.currentTime, 0.015)
  }

  // Play a sound of the bank so that it is heard at `time`. A sound in a choke `group` cuts off the one
  // before it in that group, as it would on a real instrument. Returns the sound, for `silence`.
  play({ buffer, lead }, time, { group = null, level = 1 } = {}) {
    const start = Math.max(this.ctx.currentTime, time - lead)
    const item = this._start(buffer, start, 0, level)
    if (group) {
      const before = this.ringing.get(group)
      if (before) this._choke(before, start)
      this.ringing.set(group, item)
    }
    return item
  }

  // Play a stretch of samples whose first one belongs at `time`, which may already have passed.
  playSamples(data, time, level) {
    const { ctx } = this
    const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buffer.copyToChannel(data, 0)
    return this._start(buffer, Math.max(ctx.currentTime, time), Math.max(0, ctx.currentTime - time), level)
  }

  // Silence these sounds, or all of them: the ones not yet begun never sound, the rest fade at once.
  silence(items = this.items) {
    const now = this.ctx.currentTime
    for (const item of items) {
      if (item.end <= now) continue
      if (item.start > now) {
        item.source.stop()
      } else {
        // A choke may be waiting for this sound. Left there, it would lift the gain again on its way.
        const { gain } = item.gain
        const level = gain.value
        gain.cancelScheduledValues(now)
        gain.setValueAtTime(level, now)
        gain.setTargetAtTime(0, now, FADE_SEC)
        item.source.stop(now + FADE_SEC * 10)
      }
      item.end = now // done with: nothing that comes later may touch its gain
    }
    if (items === this.items) {
      this.items = []
      this.ringing.clear()
    }
  }

  _start(buffer, start, offset, level) {
    const { ctx } = this
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = level
    source.connect(gain)
    gain.connect(this.output)
    source.start(start, offset)
    const now = ctx.currentTime
    this.items = this.items.filter((item) => item.end > now)
    const item = { source, gain, level, start, end: start + buffer.duration - offset }
    this.items.push(item)
    return item
  }

  _choke(item, at) {
    const now = this.ctx.currentTime
    if (item.end <= now) return
    const from = Math.max(now, at - CHOKE_SEC)
    item.gain.gain.setValueAtTime(item.level, from)
    item.gain.gain.linearRampToValueAtTime(0, Math.max(from, at))
  }
}
