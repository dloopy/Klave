// Renders sounds away from the page, where a slow device could otherwise miss a beat over it.
import { renderDrum } from '../drums'
import { renderVoice } from '../voices'

self.onmessage = ({ data: { sampleRate, list } }) => {
  for (const { type, id } of list) {
    const sounds = type === 'drum' ? renderDrum(id, sampleRate) : renderVoice(id, sampleRate)
    // Copied to their own length: a sound is a stretch of a longer buffer, and only it should travel.
    const set = Object.fromEntries(Object.entries(sounds).map(([name, { data, lead }]) => [name, { data: data.slice(), lead }]))
    self.postMessage({ type, id, set }, Object.values(set).map(({ data }) => data.buffer))
  }
  self.postMessage(null)
}
