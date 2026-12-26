import { useEffect, useRef, useState } from 'react'

// The device is drawn at one fixed size and scaled as a whole to fit the window, like a photo of an object.
export function fitScale(viewW, viewH, { width, height, marginX, marginY, max }) {
  const scale = Math.min((viewW - marginX * 2) / width, (viewH - marginY * 2) / height, max)
  return Math.max(0.4, scale)
}

const near = (a, b) => Math.abs(a / b - 1) < 0.03

// Follows the browser's own zoom. Zooming in leaves the page fewer pixels, and fitting the device to
// those would shrink it by just as much: nothing would grow for a player who needs it larger. A zoom
// is told from an ordinary resize by the pixels growing as their number drops, or, in Safari, which
// does not say so, by both sides of the page shrinking alike inside a window that stays the same.
// (A phone is never zoomed like this: pinching enlarges the picture and leaves the page as it is.)
// A view is { width, height, outer: the window's own width, ratio: devicePixelRatio, mouse }.
export function zoomBetween(before, now) {
  const grown = before.width / now.width
  if (Math.abs(grown - 1) < 0.01) return 1
  const denser = now.ratio !== before.ratio && near(now.ratio / before.ratio, grown)
  const alike = now.mouse && now.outer === before.outer && near(before.height / now.height, grown)
  return denser || alike ? grown : 1
}

const look = () => ({
  width: window.innerWidth, height: window.innerHeight, outer: window.outerWidth, ratio: window.devicePixelRatio,
  mouse: window.matchMedia?.('(any-pointer: fine)').matches ?? true,
})

export function useStageScale({ width, height }) {
  const zoom = useRef(1)

  const measure = (view) => {
    const across = view.width * zoom.current
    const down = view.height * zoom.current
    // The backdrop keeps a line free above the device (the way back) and one below (maker, finishes).
    // On a phone on its side those are in the corners, clear of the device, and it needs the height.
    const wide = across >= 720
    const marginY = !wide ? 40 : down < 560 ? 12 : 64
    return fitScale(across, down, { width, height, marginX: wide ? 40 : 12, marginY, max: 1.3 })
  }

  // Measured before anything is drawn: a phone would widen its page to a device that is too large.
  const [scale, setScale] = useState(() => measure(look()))

  useEffect(() => {
    let view = look()
    const update = () => {
      const now = look()
      zoom.current = Math.max(1, zoom.current * zoomBetween(view, now))
      view = now
      // The lines around the device then take their place above and below it, instead of floating over it.
      document.documentElement.toggleAttribute('data-zoomed', zoom.current > 1.02)
      setScale(measure(now))
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height])
  return scale
}
