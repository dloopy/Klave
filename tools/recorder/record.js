// Records test clips of a bass for the tuner and Pocket, raw from the input, and saves each one
// into test-audio/ through the dev server (see save-plugin.js). Dev tool: not part of Klave.

const STEPS = [
  { id: 'silence', name: 'Silence', how: 'Hand resting on the strings so nothing rings. Records 4 seconds of the input with nothing played.', fixed: 4 },
  { id: 'b-open', name: 'Low B, open', how: 'Pluck once, normally, and let it ring out.', five: true },
  { id: 'e-open', name: 'E string, open', how: 'Pluck once, normally, and let it ring out.' },
  { id: 'a-open', name: 'A string, open', how: 'Pluck once, normally, and let it ring out.' },
  { id: 'd-open', name: 'D string, open', how: 'Pluck once, normally, and let it ring out.' },
  { id: 'g-open', name: 'G string, open', how: 'Pluck once, normally, and let it ring out.' },
  { id: 'e-soft', name: 'E string, soft', how: 'Pluck as gently as you would while tuning quietly, and let it ring out.' },
  { id: 'e-hard', name: 'E string, hard', how: 'Pluck hard, and let it ring out.' },
  { id: 'a-fret5', name: 'A string, 5th fret (D)', how: 'A fretted note: hold it down and let it ring out.' },
  { id: 'e-harm12', name: 'E string, 12th fret harmonic', how: 'Touch the string lightly over the 12th fret, pluck, and let it ring.' },
  { id: 'a-repluck', name: 'A string, plucked again and again', how: 'Pluck the open A about once a second, eight times, as if checking it. Then let it ring out.', cap: 20 },
  { id: 'e-turn', name: 'E string while turning the peg', how: 'Pluck the E, then slowly turn its peg a little flat and back up to pitch while it rings.', cap: 25 },
]

const CAP_SEC = 25            // longest clip
const QUIET_FOR = 1.2         // seconds below the threshold before a clip ends itself
const FADED = 10 ** (-60 / 20) // a note this far below its loudest has died away
const BLOCK = 2048

const $ = (id) => document.getElementById(id)
const dbfs = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity)
const fmtDb = (x) => (Number.isFinite(dbfs(x)) ? `${dbfs(x).toFixed(1)} dB` : '–∞ dB')

const worklet = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = null; this.n = 0 }
  process(inputs) {
    const input = inputs[0]
    if (!input || !input.length) return true
    const frames = input[0].length
    if (!this.buf || this.buf.length !== input.length) { this.buf = input.map(() => new Float32Array(${BLOCK})); this.n = 0 }
    for (let c = 0; c < input.length; c++) this.buf[c].set(input[c], this.n)
    this.n += frames
    if (this.n >= ${BLOCK}) {
      this.port.postMessage(this.buf, this.buf.map((b) => b.buffer))
      this.buf = input.map(() => new Float32Array(${BLOCK}))
      this.n = 0
    }
    return true
  }
}
registerProcessor('tap', Tap)`

const app = {
  ctx: null, stream: null, source: null, tap: null, track: null,
  channels: 0, chosen: 0, peaks: [], held: [],
  noiseRms: 0, rec: null, done: {},
}

// ── Input ─────────────────────────────────────────────────────────────────────

async function open(deviceId) {
  app.stream?.getTracks().forEach((t) => t.stop())
  app.source?.disconnect()
  app.stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      channelCount: { ideal: 2 },
    },
  })
  app.track = app.stream.getAudioTracks()[0]
  if (!app.ctx) {
    app.ctx = new AudioContext({ latencyHint: 'interactive' })
    await app.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' })))
  }
  await app.ctx.resume()
  app.source = app.ctx.createMediaStreamSource(app.stream)
  app.tap?.disconnect()
  app.tap = new AudioWorkletNode(app.ctx, 'tap', {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
    channelCount: app.track.getSettings().channelCount || 2, channelCountMode: 'explicit', channelInterpretation: 'discrete',
  })
  app.tap.port.onmessage = (e) => onBlock(e.data)
  app.source.connect(app.tap)
  // A worklet with nowhere to send its output may never be run, so it goes to a silent gain.
  const mute = app.ctx.createGain()
  mute.gain.value = 0
  app.tap.connect(mute).connect(app.ctx.destination)
  app.channels = 0
  await listDevices()
}

async function listDevices() {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
  const current = app.track?.getSettings().deviceId
  const select = $('device')
  select.replaceChildren(...devices.map((d) => new Option(d.label || 'Input', d.deviceId, false, d.deviceId === current)))
  select.disabled = false
}

function buildMeters(count) {
  app.channels = count
  app.peaks = Array(count).fill(0)
  app.held = Array(count).fill(0)
  if (app.chosen >= count) app.chosen = 0
  $('meters').innerHTML = Array.from({ length: count }, (_, c) => `
    <div class="meter ${c === app.chosen ? 'chosen' : ''}" data-c="${c}">
      <span>Input ${c + 1}</span><div class="bar"><i></i></div><span class="db">–</span>
    </div>`).join('')
  $('meters').querySelectorAll('.meter').forEach((el) => el.addEventListener('click', () => {
    app.chosen = Number(el.dataset.c)
    $('meters').querySelectorAll('.meter').forEach((m) => m.classList.toggle('chosen', m === el))
  }))
  updateButtons()
}

function onBlock(channels) {
  if (channels.length !== app.channels) buildMeters(channels.length)
  channels.forEach((data, c) => {
    let peak = 0
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
    app.peaks[c] = Math.max(peak, app.peaks[c] * 0.93)
    app.held[c] = Math.max(peak, app.held[c] * 0.995)
  })
  if (app.rec) record(channels[app.chosen])
}

function drawMeters() {
  const meters = $('meters').querySelectorAll('.meter')
  meters.forEach((el, c) => {
    const db = dbfs(app.peaks[c])
    el.querySelector('i').style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`
    el.querySelector('.db').textContent = Number.isFinite(db) ? `${db.toFixed(0)} dB` : '–'
  })
  const held = dbfs(app.held[app.chosen] ?? 0)
  const advice = $('advice')
  if (!app.channels) advice.textContent = 'Play a note and click the channel your bass is on.'
  else if (held > -1) { advice.textContent = 'Clipping: turn the gain down on the Apollo a little.'; advice.className = 'bad' }
  else if (held < -40) { advice.textContent = 'Play a note and click the channel your bass is on.'; advice.className = 'dim' }
  else if (held < -24) { advice.textContent = `Quiet (peaks ${held.toFixed(0)} dB). Fine to record as it is: this is the case the tuner must handle. Keep the gain where you normally have it.`; advice.className = 'dim' }
  else { advice.textContent = `Level good (peaks ${held.toFixed(0)} dB). Keep the gain where you normally have it.`; advice.className = 'dim' }
  requestAnimationFrame(drawMeters)
}

// ── Recording ─────────────────────────────────────────────────────────────────

function record(data) {
  const r = app.rec
  r.blocks.push(data.slice())
  r.frames += data.length
  let sum = 0
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
  const rms = Math.sqrt(sum / data.length)
  r.loudest = Math.max(r.loudest, rms)
  const secs = r.frames / app.ctx.sampleRate
  r.el.querySelector('.status').textContent = `Recording… ${secs.toFixed(1)} s`
  if (r.step.fixed) {
    if (secs >= r.step.fixed) stop()
    return
  }
  // Ends once a note has been played and has then died away into the noise.
  const floor = Math.max(app.noiseRms * 2, 0.00005)
  const played = r.loudest > floor * 8
  const threshold = Math.max(floor, r.loudest * FADED)
  r.quiet = played && rms < threshold ? r.quiet + data.length / app.ctx.sampleRate : 0
  if (r.quiet >= QUIET_FOR || secs >= (r.step.cap ?? CAP_SEC)) stop()
}

function start(step, el) {
  if (app.rec) stop()
  app.rec = { step, el, blocks: [], frames: 0, loudest: 0, quiet: 0 }
  el.classList.add('live')
  updateButtons()
}

async function stop() {
  const r = app.rec
  if (!r) return
  app.rec = null
  r.el.classList.remove('live')
  const samples = new Float32Array(r.frames)
  let at = 0
  for (const b of r.blocks) { samples.set(b, at); at += b.length }
  let peak = 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) { peak = Math.max(peak, Math.abs(samples[i])); sum += samples[i] * samples[i] }
  const rms = Math.sqrt(sum / Math.max(1, samples.length))
  if (r.step.id === 'silence') app.noiseRms = rms
  const name = `${r.step.id}.wav`
  const status = r.el.querySelector('.status')
  status.textContent = 'Saving…'
  updateButtons()
  try {
    await save(name, wav(samples, app.ctx.sampleRate))
    app.done[r.step.id] = { file: name, seconds: +(samples.length / app.ctx.sampleRate).toFixed(2), peakDb: +dbfs(peak).toFixed(1), rmsDb: +dbfs(rms).toFixed(1), at: new Date().toISOString() }
    await save('session.json', new Blob([JSON.stringify(session(), null, 2)], { type: 'application/json' }))
    r.el.classList.add('done')
    status.textContent = `✓ ${app.done[r.step.id].seconds} s · peak ${fmtDb(peak)} · saved as test-audio/${name}`
  } catch (error) {
    status.textContent = `Could not save (${error.message}). Is this page open from npm run dev?`
  }
  updateButtons()
}

function session() {
  const settings = app.track?.getSettings() ?? {}
  return {
    device: app.track?.label ?? '', channel: app.chosen + 1, channelsOffered: app.channels,
    sampleRate: app.ctx.sampleRate, baseLatency: app.ctx.baseLatency, inputLatency: settings.latency,
    processing: { echoCancellation: settings.echoCancellation, noiseSuppression: settings.noiseSuppression, autoGainControl: settings.autoGainControl },
    userAgent: navigator.userAgent, fiveString: $('five').checked, clips: app.done,
  }
}

async function save(name, blob) {
  const res = await fetch(`/__recorder/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob, headers: { 'X-Klave-Recorder': '1' } })
  if (!res.ok) throw new Error(`server said ${res.status}`)
}

// Mono 32-bit float WAV: the samples exactly as the browser handed them over.
function wav(samples, sampleRate) {
  const header = new DataView(new ArrayBuffer(44))
  const text = (at, s) => [...s].forEach((ch, i) => header.setUint8(at + i, ch.charCodeAt(0)))
  text(0, 'RIFF'); header.setUint32(4, 36 + samples.byteLength, true); text(8, 'WAVE')
  text(12, 'fmt '); header.setUint32(16, 16, true); header.setUint16(20, 3, true); header.setUint16(22, 1, true)
  header.setUint32(24, sampleRate, true); header.setUint32(28, sampleRate * 4, true); header.setUint16(32, 4, true); header.setUint16(34, 32, true)
  text(36, 'data'); header.setUint32(40, samples.byteLength, true)
  return new Blob([header, samples], { type: 'audio/wav' })
}

// ── Page ──────────────────────────────────────────────────────────────────────

function buildSteps() {
  const five = $('five').checked
  $('steps').innerHTML = ''
  STEPS.filter((s) => five || !s.five).forEach((step) => {
    const li = document.createElement('li')
    li.dataset.id = step.id
    if (app.done[step.id]) li.classList.add('done')
    const d = app.done[step.id]
    li.innerHTML = `
      <div><div class="name">${step.name}</div><div class="how">${step.how}</div>
      <div class="status">${d ? `✓ ${d.seconds} s · peak ${d.peakDb} dB · saved as test-audio/${d.file}` : ''}</div></div>
      <button class="rec">${d ? 'Redo' : 'Record'}</button>`
    li.querySelector('button').addEventListener('click', () => (app.rec?.el === li ? stop() : start(step, li)))
    $('steps').appendChild(li)
  })
  updateButtons()
}

function updateButtons() {
  document.querySelectorAll('#steps li').forEach((li) => {
    const btn = li.querySelector('button')
    const live = app.rec?.el === li
    btn.classList.toggle('on', live)
    btn.textContent = live ? 'Stop' : app.done[li.dataset.id] ? 'Redo' : 'Record'
    btn.disabled = !app.channels || (Boolean(app.rec) && !live)
  })
  const ids = STEPS.filter((s) => $('five').checked || !s.five).map((s) => s.id)
  const left = ids.filter((id) => !app.done[id]).length
  $('finish').textContent = left
    ? `${left} clip${left === 1 ? '' : 's'} to go. When every clip has a check, tell Claude in the conversation that the recordings are in.`
    : 'All clips are in. Tell Claude in the conversation that the recordings are in.'
}

$('connect').addEventListener('click', async () => {
  try {
    await open(null)
    $('connect').textContent = 'Input allowed'
    $('connect').disabled = true
  } catch (error) {
    $('advice').textContent = `The input could not be opened: ${error.message}`
    $('advice').className = 'bad'
  }
})
$('device').addEventListener('change', (e) => open(e.target.value))
$('five').addEventListener('change', buildSteps)
buildSteps()
requestAnimationFrame(drawMeters)
