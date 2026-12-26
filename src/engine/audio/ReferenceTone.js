// A note held for as long as it is wanted, to tune or play against. A bowed-bass kind of tone: a
// fundamental with a strong second and third partial so the pitch survives small speakers, from two
// oscillators a few cents apart so it moves like a real string.
const PARTIALS = [0, 1, 0.62, 0.45, 0.28, 0.2, 0.12, 0.08, 0.05, 0.03]
const LEVEL = 0.17

export class ReferenceTone {
  constructor(ctx, output) {
    this.ctx = ctx
    this.output = output
    this.sounding = null
  }

  // Sound this frequency, gliding there if a note is already held.
  play(hz) {
    const { ctx } = this
    if (this.sounding) {
      this.sounding.oscs.forEach((osc) => osc.frequency.setTargetAtTime(hz, ctx.currentTime, 0.02))
      return
    }
    const wave = ctx.createPeriodicWave(new Float32Array(PARTIALS.length), Float32Array.from(PARTIALS))
    const gain = ctx.createGain()
    gain.gain.value = 0
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 2200
    filter.connect(gain)
    gain.connect(this.output)
    const oscs = [-3, 3].map((cents) => {
      const osc = ctx.createOscillator()
      osc.setPeriodicWave(wave)
      osc.frequency.value = hz
      osc.detune.value = cents
      osc.connect(filter)
      osc.start()
      return osc
    })
    gain.gain.setTargetAtTime(LEVEL, ctx.currentTime, 0.09)
    this.sounding = { gain, oscs }
  }

  stop() {
    if (!this.sounding) return
    const { gain, oscs } = this.sounding
    const now = this.ctx.currentTime
    gain.gain.setTargetAtTime(0, now, 0.06)
    oscs.forEach((osc) => osc.stop(now + 0.5))
    this.sounding = null
  }
}
