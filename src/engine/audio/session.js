// What kind of audio page this is, for phones that ask (Safari's Audio Session).
// 'playback' lets the click sound with an iPhone's ring switch on silent, but Safari refuses to open
// an input while it is set. So it has one owner, here, and an input says so *before* it opens.
let inputs = 0

function apply() {
  const session = globalThis.navigator?.audioSession
  if (!session) return
  try { session.type = inputs > 0 ? 'play-and-record' : 'playback' } catch { /* older Safari: nothing to set */ }
}

export const claimPlayback = apply

// Call before asking for an input. Returns the function that gives it back; calling that twice is harmless.
export function claimInput() {
  let held = true
  inputs += 1
  apply()
  return () => {
    if (!held) return
    held = false
    inputs -= 1
    apply()
  }
}
