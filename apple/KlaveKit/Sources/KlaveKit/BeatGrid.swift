/// Where each beat falls, counted in samples of the audio output.
///
/// Beats sit at exact fractional positions and are rounded only when they are played, so a tempo
/// never drifts however long it runs. A tempo change keeps the beat it happens on in place and
/// moves the beats after it, the way the web engine changes tempo on the beat.
public struct BeatGrid: Sendable, Equatable {
    public let sampleRate: Double
    public private(set) var bpm: Double

    // The beat the current tempo is counted from, and where it fell.
    private var anchorBeat: Int
    private var anchorSample: Double

    public init(bpm: Double, sampleRate: Double, startSample: Double = 0) {
        precondition(bpm > 0 && sampleRate > 0)
        self.bpm = bpm
        self.sampleRate = sampleRate
        anchorBeat = 0
        anchorSample = startSample
    }

    /// Samples from one beat to the next at the current tempo.
    public var period: Double { sampleRate * 60 / bpm }

    /// The exact position of a beat. Beats before the last tempo change are not remembered.
    public func position(ofBeat beat: Int) -> Double {
        anchorSample + Double(beat - anchorBeat) * period
    }

    /// The sample a beat starts on.
    public func sample(ofBeat beat: Int) -> Int64 {
        Int64(position(ofBeat: beat).rounded())
    }

    /// The first beat that starts on or after `sample`.
    public func firstBeat(atOrAfter sample: Int64) -> Int {
        var beat = anchorBeat + Int(((Double(sample) - anchorSample) / period).rounded(.up))
        while self.sample(ofBeat: beat - 1) >= sample { beat -= 1 }
        while self.sample(ofBeat: beat) < sample { beat += 1 }
        return beat
    }

    /// Changes the tempo from `beat` on. That beat keeps its place; the ones after it move.
    public mutating func setTempo(_ bpm: Double, fromBeat beat: Int) {
        precondition(bpm > 0)
        anchorSample = position(ofBeat: beat)
        anchorBeat = beat
        self.bpm = bpm
    }
}
