// Connects the input to the pitch tracker and hands its readings on.
import { WorkletListener } from '../input/WorkletListener'
import url from './tuner.worklet.js?worker&url'

export { url as tunerWorklet }

export class TunerListener extends WorkletListener {
  // onReading(reading | null, level): reading is { hz, level, clarity, heldSec }, null for silence.
  constructor(engine, input, { onReading, onLost }) {
    super(engine, input, { url, name: 'tuner', onLost })
    this.onReading = onReading
  }

  _message({ reading, level }) {
    this.onReading(reading, Math.min(1, level))
  }
}
