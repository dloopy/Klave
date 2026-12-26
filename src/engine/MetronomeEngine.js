// The metronome itself: the transport, and the scheduler that hands beats to the audio clock a little
// ahead of time, so the timing never depends on how busy the page is. It keeps a record of what it
// scheduled, so the screen can draw exactly what is being heard.
//
// What a beat consists of is worked out in `beat.js`; making and silencing sound is `audio/Player.js`;
// remembering a run for listening back is `Tape.js`.
import { createClock } from './audio/clock'
import { Player } from './audio/Player'
import { ReferenceTone } from './audio/ReferenceTone'
import { claimPlayback } from './audio/session'
import { SoundBank } from './audio/SoundBank'
import { beatSounds, clickSound, countBeat, drumSound, drumsOf, grooveSteps, playBeat } from './beat'
import { activeGroove, hitKind } from './grooves'
import { climbDirection, climbNext, isGapBar, toneFrequency } from './music'
import { Tape, dropBefore } from './Tape'

const LOOKAHEAD_SEC = 0.12  // how far ahead sounds are handed to the audio clock
const START_DELAY_SEC = 0.08
const REPLAY_DELAY_SEC = 0.15
const LATE_SEC = 0.01       // a sound this overdue was missed, and is left out
const STALE_TICK_SEC = 0.25 // ticks older than this are dropped instead of drawn (tab was hidden)
const GRID_MEMORY = 128     // how many past click times are kept for the pocket meter
const TAKE_LEVEL = 0.5      // the recording of the player is brought to this peak for playback

const IDLE = Object.freeze({ running: false, phase: 'idle', bar: 0, beat: 0, frac: 0, rest: false })

export class MetronomeEngine {
  // `random` decides which beats drop out; tests pass their own.
  constructor({ random = Math.random } = {}) {
    this.random = random
    this.cfg = null
    this.running = false
    this.live = 120       // the tempo being played right now (differs from cfg.bpm during a climb)
    this.queue = []       // events worked out but not yet handed over, in time order
    this.beats = []       // beats handed to the audio clock, oldest first
    this.pending = []     // ticks scheduled but not yet shown, in time order
    this.grid = []        // times of recent clicks, sounded or not, for the pocket meter
    this.preview = []     // sounds of an audition or a calibration
    this.previewTimers = [] // …and the ticks that draw it
    this.measuredBy = 0   // when the last calibration click will have been heard
    this.tape = new Tape()
    this.take = null      // the last bars of the run that has just ended, cut from the tape
    this.replaying = null // set while a take is being played back
    this.tickListeners = new Set()
    this.startListeners = new Set()
    this.bank = new SoundBank()
    // These exist once the audio is open.
    this.ctx = null
    this.clock = null
    this.player = null
    this.tone = null
  }

  // ── Configuration ──────────────────────────────────────────────────────────
  // cfg: { bpm, meter, accents, per, swing, mix, shift, voice, groove, level, count, climb, gap, tune }
  configure(cfg) {
    const prev = this.cfg
    this.cfg = cfg
    const climbChanged = !prev || prev.bpm !== cfg.bpm || prev.climb.on !== cfg.climb.on ||
      prev.climb.target !== cfg.climb.target
    if (climbChanged) this._resetClimb()
    if (prev && prev.meter.id !== cfg.meter.id) this.beatNo = 0
    if (this.ctx && prev?.level !== cfg.level) this.player.setLevel(cfg.level)
    this._applyTone()
  }

  // The groove being played, or null when the click plays alone.
  _groove() {
    return activeGroove(this.cfg.groove.id, this.cfg.meter.id)
  }

  _resetClimb() {
    this.live = this.cfg.bpm
    this.climbDir = this.cfg.climb.on ? climbDirection(this.cfg.bpm, this.cfg.climb.target) : 0
    this.barsAtTempo = 0
  }

  // ── The audio device ───────────────────────────────────────────────────────
  // Render the sounds before they are asked for: the ones the settings call for, then the rest.
  prepare() {
    this.bank.prepare(this._wanted())
  }

  _wanted() {
    if (!this.cfg) return []
    const groove = this._groove()
    return [{ type: 'voice', id: this.cfg.voice }, ...(groove ? drumsOf(groove).map((id) => ({ type: 'drum', id })) : [])]
  }

  // Browsers only allow sound after a user gesture, so this is called from clicks and key presses.
  unlock() {
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext
      if (!Ctx) return null
      this.ctx = new Ctx({ latencyHint: 'interactive' })
      claimPlayback()
      this.player = new Player(this.ctx, this.cfg?.level)
      this.bank.open(this.ctx, this._wanted())
      this.tone = new ReferenceTone(this.ctx, this.player.output)
      this.clock = createClock(() => this._schedule())
      // A phone call or an alarm takes the audio away; it has to be asked for again afterwards.
      this.ctx.onstatechange = () => this.wake()
    }
    this.wake()
    return this.ctx
  }

  // Get the audio going again if the browser has paused it. Does nothing before the first gesture.
  wake() {
    const { ctx } = this
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return
    if (globalThis.document?.visibilityState === 'hidden') return // asked again when the page is back
    ctx.resume?.()?.catch?.(() => { /* not without a gesture: the next one asks again */ })
  }

  // Releases the audio device. The engine can be used again: the next gesture reopens it.
  dispose() {
    this.stop()
    this.bank.close()
    if (!this.ctx) return
    this._cutPreview()
    this.clock.dispose()
    this.ctx.onstatechange = null
    this.ctx.close?.()
    this.ctx = this.clock = this.player = this.tone = null
  }

  // The reference tone: sounding whenever the tuner is on and set to play rather than listen.
  _applyTone() {
    const { tune } = this.cfg
    if (tune.on && tune.mode === 'tone') {
      if (this.unlock()) this.tone.play(toneFrequency(tune.tone, tune.a4))
    } else {
      this.tone?.stop()
    }
  }

  // Hand one sound of a beat to the player.
  _sound({ voice, drum, kind, stroke, group, level }, time) {
    const sound = drum ? this.bank.drum(drum)[stroke] : this.bank.voice(voice)[kind]
    if (this.running && !this.replaying) this.tape.sounds.push({ time, sound, group, level })
    return this.player.play(sound, time, { group, level })
  }

  // ── Sounds outside a run ───────────────────────────────────────────────────
  // One click right now, so a voice or a level can be heard while setting it. It replaces whatever
  // was being auditioned.
  audition(kind = 'down') {
    const ctx = this.unlock()
    if (this._measuring) return
    this._cutPreview()
    if (!ctx || this.running || !this.cfg) return
    this.preview.push(this._sound(clickSound(this.cfg, kind), ctx.currentTime + 0.02))
    this._emit({ time: 0, bar: 0, beat: 0, sub: 0, at: 0, kind, silent: null, count: false })
  }

  // One bar of the chosen groove, so it can be heard, and seen, while choosing it.
  auditionGroove() {
    const ctx = this.unlock()
    if (this._measuring) return
    this._cutPreview()
    const groove = this.cfg && this._groove()
    if (!ctx || this.running || !groove) return
    const dur = 60 / this.cfg.bpm
    const wait = 0.06
    const first = ctx.currentTime + wait
    for (let beat = 0; beat < this.cfg.meter.n; beat++) {
      grooveSteps(this.cfg, groove, 0, beat).forEach(({ at, hits }, sub) => {
        if (hits.length === 0) return
        const after = (beat + at) * dur
        for (const hit of hits) this.preview.push(this._sound(drumSound(hit), first + after))
        const tick = { time: 0, bar: 0, beat, sub, at, kind: hitKind(hits), silent: null, count: false, drums: hits }
        this.previewTimers.push(setTimeout(() => this._emit(tick), (wait + after + this.outputLatency()) * 1000))
      })
    }
  }

  // Nothing is auditioned while the delay is being measured: it would cut off the clicks being listened for.
  get _measuring() {
    return Boolean(this.ctx) && this.ctx.currentTime < this.measuredBy
  }

  stopAudition() {
    if (!this._measuring) this._cutPreview()
  }

  stopCalibration() {
    if (this._measuring) this._cutPreview()
  }

  _cutPreview() {
    this.measuredBy = 0
    this.previewTimers.forEach(clearTimeout)
    this.previewTimers = []
    if (this.preview.length) this.player?.silence(this.preview)
    this.preview = []
  }

  // A run of plain clicks at known times, for measuring the delay to the input. Starting the
  // metronome cuts them off. Returns the times they were scheduled for.
  calibrationClicks(count = 8, gapSec = 0.3) {
    const ctx = this.unlock()
    this._cutPreview()
    if (!ctx || this.running) return []
    const first = ctx.currentTime + 0.25
    this.measuredBy = first + count * gapSec
    return Array.from({ length: count }, (_, i) => {
      const time = first + i * gapSec
      this.preview.push(this._sound({ voice: 'click', kind: 'down', group: 'voice:click', level: 1 }, time))
      return time
    })
  }

  // ── Transport ──────────────────────────────────────────────────────────────
  start() {
    const ctx = this.unlock()
    if (!ctx || this.running) return
    this._begin()
    // Every sound the run opens with is ready before the first beat is due, not during it.
    for (const { type, id } of this._wanted()) this.bank[type](id)
    this.grid = []
    this.tape = new Tape()
    this.take = null
    this.beatNo = 0
    this.countTotal = this.cfg.count.on ? this.cfg.count.bars * this.cfg.meter.n : 0
    this.countDone = 0
    this.nextDropped = false // the first beat is never dropped
    this._resetClimb()
    this.nextTime = ctx.currentTime + START_DELAY_SEC
    this._schedule()
    this.clock.start()
  }

  stop() {
    if (!this.running) return
    const ended = this.heardTime()
    this.running = false
    this.clock.stop()
    this.queue = []
    this.beats = []
    this.pending = []
    this.player.silence()
    // A playback that is stopped leaves the take as it was, ready to be played again.
    if (this.replaying) this.replaying = null
    else this.take = this.tape.cut(ended)
    this._resetClimb()
  }

  // What a run and a playback have in common when they begin.
  _begin() {
    this._cutPreview()
    this.running = true
    this.queue = []
    this.beats = []
    this.pending = []
    this.startListeners.forEach((listener) => listener())
  }

  // ── Listening back ─────────────────────────────────────────────────────────
  // Play the take back exactly as it was heard: the same clicks and drums at the same moments, with
  // the same beats and plucks on the screen. `recording`, if given, is what the player played over
  // it: { data: Float32Array, startsAt: when its first sample arrived, latencySec: the trip from
  // click to input }. It is laid over the clicks where the player really was against them.
  replay(recording = null) {
    const ctx = this.unlock()
    const { take } = this
    if (!ctx || !take) return false
    this.stop()
    this.take = take
    this._begin()
    const delta = ctx.currentTime + REPLAY_DELAY_SEC - take.from // how much later everything happens this time
    this.replaying = { delta, sound: 0, beat: 0, tick: 0, ends: take.to + delta }

    if (recording && recording.data.length > 0) {
      let top = 0
      for (let i = 0; i < recording.data.length; i++) top = Math.max(top, Math.abs(recording.data[i]))
      // A sample that arrived at time t was played `latencySec` before that, against the click.
      const when = recording.startsAt - recording.latencySec + delta
      this.player.playSamples(recording.data, when, top > 0.0005 ? Math.min(8, TAKE_LEVEL / top) : 1)
    }

    this._schedule()
    this.clock.start()
    return true
  }

  // The moment of the original run now being heard, while a take plays back; otherwise null.
  replayTime() {
    return this.replaying ? this.heardTime() - this.replaying.delta : null
  }

  _scheduleReplay() {
    const { take } = this
    const r = this.replaying
    const horizon = this.ctx.currentTime + LOOKAHEAD_SEC
    const due = (list, index) => index < list.length && list[index].time + r.delta < horizon
    while (due(take.sounds, r.sound)) {
      const { time, sound, group, level } = take.sounds[r.sound++]
      this.player.play(sound, time + r.delta, { group, level })
    }
    while (due(take.beats, r.beat)) {
      const beat = take.beats[r.beat++]
      this.beats.push({ ...beat, time: beat.time + r.delta })
    }
    while (due(take.ticks, r.tick)) {
      const tick = take.ticks[r.tick++]
      this.pending.push({ ...tick, time: tick.time + r.delta })
    }
    if (this.heardTime() >= r.ends) this.stop()
  }

  // ── Scheduler ──────────────────────────────────────────────────────────────
  _schedule() {
    if (!this.running || !this.ctx) return
    if (this.replaying) {
      this._scheduleReplay()
    } else {
      const now = this.ctx.currentTime
      // If the scheduler was starved (a suspended tab, a sleeping laptop), step over the beats that
      // were missed instead of firing them all at once: the count carries on where the music would be.
      while (this.nextTime < now - LATE_SEC) this._nextBeat(false)
      while (this.nextTime < now + LOOKAHEAD_SEC) this._nextBeat(true)
      // Every beat still to come begins at nextTime or later, so what falls before it is complete.
      this._handOver(this.nextTime, now - LATE_SEC)
      this.tape.trim(this.nextTime)
    }
    this._forgetHeard()
  }

  // Works out the next beat and, if it is to be `heard`, puts it in the queue.
  _nextBeat(heard) {
    const time = this.nextTime
    const dur = this.countDone < this.countTotal ? this._countIn(time, heard) : this._play(time, heard)
    this.nextTime = time + dur
  }

  _countIn(time, heard) {
    const dur = 60 / this.live
    if (heard) {
      const beat = this.countDone % this.cfg.meter.n
      this._enqueue([countBeat(this.cfg, this._groove(), beat)], time, dur)
      this._beat({ time, dur, phase: 'count', bar: 0, beat, rest: false, bpm: this.live, countBeat: this.countDone, sounds: true, nextSounds: true })
    }
    this.countDone += 1
    return dur
  }

  _play(time, heard) {
    const { cfg } = this
    const n = cfg.meter.n
    const beat = this.beatNo % n
    const bar = Math.floor(this.beatNo / n)

    // A climb changes tempo on the bar line, in audio time, so the step lands exactly on the one.
    if (beat === 0 && bar > 0 && this.climbDir !== 0 && this.live !== cfg.climb.target) {
      this.barsAtTempo += 1
      if (this.barsAtTempo >= cfg.climb.every) {
        this.live = climbNext(this.live, cfg.climb, this.climbDir)
        this.barsAtTempo = 0
      }
    }

    const dur = 60 / this.live
    const dropped = this.nextDropped
    // Decide now whether the beat after this one drops out, so the screen can see it coming.
    this.nextDropped = cfg.gap.on && cfg.gap.drop > 0 && this.random() < cfg.gap.drop / 100

    if (heard) {
      const groove = this._groove()
      const { nextDropped } = this
      const { events, sounds } = playBeat(cfg, groove, { bar, beat, dropped, nextDropped })
      this._enqueue(events, time, dur)
      const next = beat + 1 === n ? { bar: bar + 1, beat: 0 } : { bar, beat: beat + 1 }
      this._beat({
        time, dur, phase: 'play', bar, beat, rest: isGapBar(bar, cfg.gap), bpm: this.live, sounds,
        nextSounds: beatSounds(cfg, groove, { ...next, dropped: nextDropped }),
        climbBar: this.barsAtTempo, climbEvery: cfg.climb.every,
      })
    }
    this.beatNo += 1
    return dur
  }

  // A beat, for the screen now and on the tape for later.
  _beat(beat) {
    this.beats.push(beat)
    this.tape.beats.push(beat)
  }

  // The queue keeps time order across beats too: a shifted click can fall after the next beat's first.
  _enqueue(events, start, dur) {
    for (const event of events) this.queue.push({ ...event, time: start + event.at * dur })
    this.queue.sort((a, b) => a.time - b.time)
  }

  // Hand everything due before `until` to the audio clock, the screen and Pocket, in time order.
  // What should have been heard before `missed` is left out.
  _handOver(until, missed) {
    let count = 0
    while (count < this.queue.length && this.queue[count].time < until) count += 1
    for (const { time, sounds, tick, onGrid } of this.queue.splice(0, count)) {
      if (time < missed) continue
      for (const sound of sounds) this._sound(sound, time)
      if (onGrid) this.grid.push(time)
      if (tick) {
        this.pending.push({ ...tick, time })
        this.tape.ticks.push({ ...tick, time })
      }
    }
    if (this.grid.length > GRID_MEMORY) this.grid.splice(0, this.grid.length - GRID_MEMORY)
  }

  // Beats and ticks that are over. The screen takes them as it draws, but a hidden page does not draw.
  _forgetHeard() {
    if (!this.running) return
    const now = this.heardTime()
    dropBefore(this.pending, now - STALE_TICK_SEC)
    let past = 0
    while (past + 1 < this.beats.length && this.beats[past + 1].time <= now) past += 1
    if (past > 0) this.beats.splice(0, past)
  }

  // ── What the screen reads ──────────────────────────────────────────────────
  // The moment being heard: the audio clock, pulled back by however long the output takes to sound.
  heardTime() {
    return this.ctx.currentTime - this.outputLatency()
  }

  outputLatency() {
    return this.ctx?.outputLatency || this.ctx?.baseLatency || 0
  }

  // Where the music is right now. `frac` runs 0 → 1 across the current beat.
  position() {
    if (!this.running || !this.ctx || this.beats.length === 0) return IDLE
    const now = this.heardTime()
    let current = null
    for (const b of this.beats) {
      if (b.time > now) break
      current = b
    }
    if (!current) return { running: true, ...this.beats[0], frac: 0 }
    return { running: true, ...current, frac: Math.min(1, (now - current.time) / current.dur) }
  }

  // Call once per frame: hands every tick that has just sounded to the listeners.
  poll() {
    if (!this.running || !this.ctx) return
    this._forgetHeard()
    const now = this.heardTime()
    let due = 0
    while (due < this.pending.length && this.pending[due].time <= now) due += 1
    this.pending.splice(0, due).forEach((tick) => this._emit(tick))
  }

  onTick(listener) {
    this.tickListeners.add(listener)
    return () => this.tickListeners.delete(listener)
  }

  // Called whenever a run or a playback begins.
  onStart(listener) {
    this.startListeners.add(listener)
    return () => this.startListeners.delete(listener)
  }

  _emit(tick) {
    this.tickListeners.forEach((listener) => listener(tick))
  }
}
