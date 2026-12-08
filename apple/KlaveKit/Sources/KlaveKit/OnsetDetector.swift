import Foundation

/// Finds where sharp sounds start in a stream of samples, such as a click heard by the microphone.
///
/// It runs inside the audio callback, so it never allocates or locks. A high-pass takes away room
/// rumble; a sound counts when it rises well above the noise floor it has been following, and for a
/// short while after that nothing else counts, so the click's own ring and the room's echo are ignored.
public struct OnsetDetector: Sendable {
    /// How far above the noise floor a sound must rise to count (8× is 18 dB).
    public var ratio: Float = 8
    /// Below this nothing counts, however quiet the room.
    public var minimumLevel: Float = 0.003

    private var filter: Biquad
    private var floor: Float = 0.001
    private let rise: Float
    private let fall: Float
    private let refractory: Int64
    private var quietFrom: Int64 = .min

    public init(sampleRate: Double, refractory seconds: Double = 0.06) {
        filter = .highpass(freq: 1000, q: 0.7, sampleRate: sampleRate)
        rise = Float(1 - exp(-1 / (0.4 * sampleRate)))
        fall = Float(1 - exp(-1 / (0.05 * sampleRate)))
        refractory = Int64(seconds * sampleRate)
    }

    /// Feeds one buffer whose first sample is `startSample`, and reports the sample of each onset.
    public mutating func process(_ samples: UnsafeBufferPointer<Float>, startSample: Int64, found: (Int64) -> Void) {
        for (i, x) in samples.enumerated() {
            let level = Float(abs(filter.process(Double(x))))
            let sample = startSample + Int64(i)
            if sample < quietFrom { continue } // still ringing from the last onset
            if level > max(floor * ratio, minimumLevel) {
                found(sample)
                quietFrom = sample + refractory
                continue
            }
            floor += (level - floor) * (level > floor ? rise : fall)
        }
    }
}
