import { useLayoutEffect, useState } from 'react'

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
// A view is { width, height, outer: the window's own width, ratio: devicePixelRatio }.
export function zoomBetween(before, now) {
  const grown = before.width / now.width
  if (Math.abs(grown - 1) < 0.01) return 1
  const denser = now.ratio !== before.ratio && near(now.ratio / before.ratio, grown)
  const alike = now.outer === before.outer && near(before.height / now.height, grown)
  return denser || alike ? grown : 1
}

export function useStageScale({ width, height }) {
  const [scale, setScale] = useState(1)

  // Measured before the first paint, so the device never appears at one size and jumps to another.
  useLayoutEffect(() => {
    const look = () => ({
      width: window.innerWidth, height: window.innerHeight, outer: window.outerWidth, ratio: window.devicePixelRatio,
    })
    let view = look()
    let zoom = 1
    const update = () => {
      const now = look()
      zoom *= zoomBetween(view, now)
      view = now
      const zoomed = zoom > 1.02 ? zoom : 1
      // The lines around the device then take their place above and below it, instead of floating over it.
      document.documentElement.toggleAttribute('data-zoomed', zoomed > 1)
      const across = now.width * zoomed
      // The backdrop keeps a line free above the device (the way back) and one below (maker, finishes).
      const wide = across >= 720
      setScale(fitScale(across, now.height * zoomed, {
        width, height, marginX: wide ? 40 : 12, marginY: wide ? 64 : 40, max: 1.3,
      }))
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [width, height])
  return scale
}
