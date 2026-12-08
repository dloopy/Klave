import Foundation

/// The studio click, ported from the `click` recipe in `src/engine/voices.js`: one short resonant
/// ping with a tick of noise on the front. Its sharp start is also what the timing test listens for.
///
/// Only the first beat of the bar and a normal beat are ported, and they are matched by peak, not by
/// the web engine's loudness measurement. That comes with the full port.
public enum ClickVoice {
    public enum Kind: Sendable { case down, beat }

    public static func render(_ kind: Kind, sampleRate sr: Double) -> [Float] {
        var out = [Double](repeating: 0, count: Int((sr * 0.06).rounded(.up)))
        let down = kind == .down
        let freq = down ? 2000.0 : 1000.0
        let tau = down ? 0.0065 : 0.005
        addPartial(&out, sr, freq: freq, amp: 1, tau: tau, attack: 0.00015)
        addPartial(&out, sr, freq: freq * 2.02, amp: 0.3, tau: tau * 0.4, attack: 0.0001)
        var rand = Mulberry32(seed: down ? 1 : 3)
        addNoise(&out, sr, &rand, amp: down ? 0.5 : 0.35, tau: 0.0007, highpass: 3000)

        // -1 dBFS for the first beat, 5 dB under it for the others, as in the web engine.
        let ceiling = 0.89 * (down ? 1 : pow(10, -5.0 / 20))
        let peak = out.reduce(0) { max($0, abs($1)) }
        return out.map { Float($0 * ceiling / peak) }
    }

    // addPartial in dsp.js: a decaying sine with a short attack.
    static func addPartial(_ out: inout [Double], _ sr: Double, freq: Double, amp: Double, tau: Double, attack: Double) {
        var phase = 0.0
        for i in out.indices {
            let t = Double(i) / sr
            phase += 2 * .pi * freq / sr
            out[i] += amp * (1 - exp(-t / attack)) * exp(-t / tau) * sin(phase)
        }
    }

    // addNoise in dsp.js: white noise through a high-pass, shaped after the filter.
    static func addNoise(_ out: inout [Double], _ sr: Double, _ rand: inout Mulberry32, amp: Double, tau: Double, highpass: Double) {
        var filter = Biquad.highpass(freq: highpass, q: 0.7, sampleRate: sr)
        for i in out.indices {
            let t = Double(i) / sr
            let noise = filter.process(rand.next() * 2 - 1)
            out[i] += amp * noise * (1 - exp(-t / 0.0002)) * exp(-t / tau)
        }
    }
}

/// The seeded random numbers of `seeded()` in dsp.js, bit for bit, so noise can match the web.
struct Mulberry32 {
    private var a: UInt32
    init(seed: UInt32) { a = seed }

    mutating func next() -> Double {
        a = a &+ 0x6d2b_79f5
        var t = (a ^ (a >> 15)) &* (1 | a)
        t = (t &+ ((t ^ (t >> 7)) &* (61 | t))) ^ t
        return Double(t ^ (t >> 14)) / 4_294_967_296
    }
}

/// An RBJ biquad, as `biquad()` in dsp.js.
struct Biquad: Sendable {
    private var b0, b1, b2, a1, a2: Double
    private var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0

    static func highpass(freq: Double, q: Double, sampleRate sr: Double) -> Biquad {
        let w = 2 * .pi * min(freq, sr * 0.49) / sr
        let cosw = cos(w)
        let alpha = sin(w) / (2 * q)
        let a0 = 1 + alpha
        return Biquad(
            b0: (1 + cosw) / 2 / a0, b1: -(1 + cosw) / a0, b2: (1 + cosw) / 2 / a0,
            a1: -2 * cosw / a0, a2: (1 - alpha) / a0
        )
    }

    private init(b0: Double, b1: Double, b2: Double, a1: Double, a2: Double) {
        (self.b0, self.b1, self.b2, self.a1, self.a2) = (b0, b1, b2, a1, a2)
    }

    mutating func process(_ x: Double) -> Double {
        let y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        (x2, x1, y2, y1) = (x1, x, y1, y)
        return y
    }
}
