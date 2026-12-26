// Remembers a run: every sound, beat and tick, with the time it was heard, so the last bars can be
// played back exactly as they were.
const TAPE_SEC = 45  // how much of a run is remembered
const TAKE_BARS = 8  // how many bars are played back…
const TAKE_SEC = 36  // …or fewer, if eight would be longer than this

export class Tape {
  constructor() {
    this.sounds = [] // { time, sound, group, level }
    this.beats = []
    this.ticks = []
  }

  // Forget what happened more than TAPE_SEC before `time`. The lists are in time order.
  trim(time) {
    for (const list of [this.sounds, this.beats, this.ticks]) dropBefore(list, time - TAPE_SEC)
  }

  // The last few whole bars of a run that stopped at `ended`, as { from, to, bars, sounds, beats, ticks }.
  // Null if less than a bar was played.
  cut(ended) {
    const starts = this.beats.filter((b) => b.phase === 'play' && b.beat === 0 && b.time < ended)
    // A bar counts once the next one has begun. The bar being played when the run stopped is kept on
    // the end of the take, but it is not somewhere to start from.
    const whole = starts.length - 1
    if (whole < 1) return null
    let first = Math.max(0, whole - TAKE_BARS)
    while (first < whole - 1 && ended - starts[first].time > TAKE_SEC) first += 1
    const from = starts[first].time
    const inside = (item) => item.time >= from && item.time < ended
    return {
      from, to: ended, bars: whole - first,
      sounds: this.sounds.filter(inside), beats: this.beats.filter(inside), ticks: this.ticks.filter(inside),
    }
  }
}

// Drop everything older than `time` from a list in time order, in one go however long the list is.
export function dropBefore(list, time) {
  let drop = 0
  while (drop < list.length && list[drop].time < time) drop += 1
  if (drop > 0) list.splice(0, drop)
}
