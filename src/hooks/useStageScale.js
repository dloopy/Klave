import { useEffect, useRef, useState } from 'react'

// The device is drawn at one fixed size and scaled as a whole to fit the window, like a photo of an object.
export function fitScale(viewW, viewH, { width, height, marginX, marginY, max }) {
  const scale = Math.min((viewW - marginX * 2) / width, (viewH - marginY * 2) / height, max)
  return Math.max(0.4, scale)
}

const near = (a, b) => Math.abs(a / b - 1) < 0.03

// The browser's own zoom. Zooming in leaves the page fewer pixels, and fitting the device to those
// would shrink it by just as much: nothing would grow for a player who needs it larger. Browsers do
// not say how far they are zoomed, so it is worked out. (A phone is never zoomed like this: pinching
// enlarges the picture and leaves the page as it is.)
// A view is { width, height: of the page; outerWidth, outerHeight: of the window; screen: its width;
// ratio: devicePixelRatio; mouse }.

// How much further one view is zoomed than another: 1 for an ordinary resize. In a zoom the page
// shrinks both ways alike while the window (in Chrome and Safari) or the screen's true number of
// pixels (in Firefox, where the window is counted in zoomed pixels too) stays what it was.
export function zoomBetween(before, now) {
  const grown = before.width / now.width
  if (!now.mouse || Math.abs(grown - 1) < 0.01) return 1
  const denser = now.ratio !== before.ratio && near(now.ratio / before.ratio, grown)
  const sameWindow = now.outerWidth === before.outerWidth && (denser || near(before.height / now.height, grown))
  const sameScreen = denser && near((now.screen * now.ratio) / (before.screen * before.ratio), 1)
  return sameWindow || sameScreen ? grown : 1
}

// How far a page that has just opened is zoomed, since browsers remember that for each site. The
// window is then wider than its page; so it is beside a side panel, but only a zoom also leaves the
// height of a browser's bars, or nothing at all in full screen, once the page is counted in full.
const BARS = [40, 250]
export function zoomAtFirst({ width, height, outerWidth, outerHeight, mouse }) {
  const zoom = outerWidth / width
  const bars = outerHeight - height * zoom
  const plausible = Math.abs(bars) < 5 || (bars > BARS[0] && bars < BARS[1])
  return mouse && zoom > 1.08 && zoom < 5.1 && plausible ? zoom : 1
}

const look = () => ({
  width: window.innerWidth, height: window.innerHeight, outerWidth: window.outerWidth, outerHeight: window.outerHeight,
  screen: window.screen.width, ratio: window.devicePixelRatio,
  mouse: window.matchMedia?.('(any-pointer: fine)').matches ?? true,
})

export function useStageScale({ width, height }) {
  const [first] = useState(look)
  const zoom = useRef(null)
  zoom.current ??= zoomAtFirst(first)

  const measure = (view) => {
    // Zoomed out, the device is fitted to the window as usual, but how far is still remembered, or the
    // way back would be taken for zooming in.
    const zoomed = Math.max(1, zoom.current)
    const across = view.width * zoomed
    const down = view.height * zoomed
    // The backdrop keeps a line free above the device (the way back) and one below (maker, finishes).
    // On a phone on its side those are in the corners, clear of the device, and it needs the height.
    const wide = across >= 720
    const marginY = !wide ? 40 : down < 560 ? 12 : 64
    return fitScale(across, down, { width, height, marginX: wide ? 40 : 12, marginY, max: 1.3 })
  }

  // Measured before anything is drawn: a phone would widen its page to a device that is too large.
  const [scale, setScale] = useState(() => measure(first))

  useEffect(() => {
    let view = first
    // The lines around the device then take their place above and below it, instead of floating over it.
    const mark = () => document.documentElement.toggleAttribute('data-zoomed', zoom.current > 1.02)
    const update = () => {
      const now = look()
      zoom.current *= zoomBetween(view, now)
      view = now
      mark()
      setScale(measure(now))
    }
    mark()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height])
  return scale
}
