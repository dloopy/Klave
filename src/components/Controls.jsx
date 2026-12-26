import { useRef } from 'react'
import { useHold } from '../hooks/hold'

const isPress = (e) => e.key === 'Enter' || e.key === ' '

// A latching key: pressed once it stays down and hands the wheel to its setting.
// Dark keys also carry a lamp, lit while their feature is on.
export function KeyCap({ label, selected, lit, hasLamp, tone, onPress }) {
  const state = hasLamp ? `, ${lit ? 'on' : 'off'}` : ''
  return (
    <button
      type="button" className="key" data-tone={tone} data-selected={selected}
      aria-label={`${label}${state}`} aria-expanded={selected}
      onClick={onPress} onPointerUp={(e) => e.currentTarget.blur()}
    >
      {hasLamp && <span className="key-lamp" data-lit={lit} />}
      <span className="key-label">{label}</span>
    </button>
  )
}

// A pad big enough to hit without looking, for tapping the tempo in. It acts on the way down, like a
// drum, and passes on when it was touched rather than when the page got round to it.
export function TapPad({ onTap }) {
  const touchedAt = useRef(-Infinity)
  return (
    <button
      type="button" className="tap" aria-label="Tap tempo"
      onPointerDown={(e) => { if (!(e.button > 0)) { touchedAt.current = e.timeStamp; onTap(e.timeStamp) } }}
      onPointerUp={(e) => e.currentTarget.blur()}
      onKeyDown={(e) => {
        if (!isPress(e)) return
        e.preventDefault()
        if (!e.repeat) onTap(e.timeStamp)
      }}
      onKeyUp={(e) => { if (isPress(e)) e.preventDefault() }}
      // A screen reader or voice control presses it without a finger or a key: a click and nothing else.
      onClick={(e) => { if (e.detail === 0 && e.timeStamp - touchedAt.current > 500) onTap(e.timeStamp) }}
    >
      <span className="tap-grip" aria-hidden="true" />
      <span className="tap-label">Tap</span>
    </button>
  )
}

// One of the five setup buttons. A press recalls its setup; holding it stores the current one,
// as on a car radio. A bar fills along the button while it is held, so storing is never a surprise.
function SetupButton({ index, active, onRecall, onStore }) {
  const { holding, begin, end, cancel } = useHold(() => onRecall(index), () => onStore(index))
  return (
    <button
      type="button" className="setup" data-active={active} data-holding={holding}
      aria-label={`Setup ${index + 1}${active ? ', in use' : ''}`}
      aria-description="Press to recall. Hold, or press Shift and Enter, to store the current settings."
      onPointerDown={(e) => {
        if (e.button > 0) return
        // A finger is tied to what it touched first; untied, sliding off the button is noticed.
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        begin()
      }}
      onPointerUp={(e) => { end(); e.currentTarget.blur() }}
      onPointerLeave={cancel} onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!isPress(e)) return
        e.preventDefault()
        if (e.repeat) return
        if (e.shiftKey) onStore(index)
        else begin()
      }}
      onKeyUp={(e) => { if (isPress(e)) { e.preventDefault(); end() } }}
      onBlur={cancel}
      // Assistive technology presses a button without a pointer or a key: that is a plain recall.
      onClick={(e) => { if (e.detail === 0) onRecall(index) }}
    >
      <span className="setup-lamp" />
      <span className="setup-number">{index + 1}</span>
    </button>
  )
}

export function SetupRow({ count, activeIndex, onRecall, onStore }) {
  return (
    <div className="setups" role="group" aria-label="Setups">
      <p className="setups-print" aria-hidden="true"><span>Setups</span><span>Hold to store</span></p>
      <div className="setups-row">
        {Array.from({ length: count }, (_, i) => (
          <SetupButton key={i} index={i} active={i === activeIndex} onRecall={onRecall} onStore={onStore} />
        ))}
      </div>
    </div>
  )
}
