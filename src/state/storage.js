// Reading and writing what is kept between visits. A browser may refuse storage altogether (cookies
// blocked, a private window) and then even looking at `localStorage` throws, or run out of room.
// Klave plays all the same: what is set simply lasts for this visit.
export function browserStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function readJson(key, storage = browserStorage()) {
  try {
    return JSON.parse(storage.getItem(key))
  } catch {
    return null
  }
}

export function writeJson(key, value, storage = browserStorage()) {
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch { /* it lasts for this visit */ }
}
