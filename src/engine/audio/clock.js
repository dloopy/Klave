// What wakes the scheduler. A worker does it, because its timers keep going when the tab is in the
// background, where the page's own are throttled. But a worker is a file that has to arrive first, and
// the click must not wait for it: the page's timer leads every run until the worker is heard from.
// One clock serves every run, so the file is only ever fetched once.
const INTERVAL_MS = 25 // how often the scheduler wakes up

export function createClock(onTick) {
  let on = false
  let timer = null
  let worker = null
  const rest = () => { clearInterval(timer); timer = null }
  const lead = () => { rest(); if (on) timer = setInterval(onTick, INTERVAL_MS) }

  if (typeof Worker !== 'undefined') {
    try {
      worker = new Worker(new URL('./clock.worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = () => {
        if (!on) return // the last beat of a run that has just been stopped
        rest()
        onTick()
      }
      worker.onerror = () => { worker = null; lead() }
    } catch {
      worker = null
    }
  }

  return {
    start() { on = true; lead(); worker?.postMessage(INTERVAL_MS) },
    stop() { on = false; rest(); worker?.postMessage(0) },
    dispose() { on = false; rest(); worker?.terminate(); worker = null },
  }
}
