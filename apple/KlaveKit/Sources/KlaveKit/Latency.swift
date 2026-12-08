/// Pairs each click that was played with the sound the microphone heard after it.
///
/// A click waits for up to `window` seconds. A sound is paired with the latest click before it, so the
/// delay being measured must be shorter than one beat. A sound with no click waiting is a stray
/// (a voice, a knock on the table), and a click that hears nothing is missed.
public struct LatencyMatcher: Sendable {
    public let window: Double
    public private(set) var missed = 0
    public private(set) var strays = 0
    private var waiting: [Double] = []

    public init(window: Double = 0.4) { self.window = window }

    public mutating func played(at seconds: Double) {
        waiting.append(seconds)
    }

    /// Returns how long after its click a sound was heard, or nil if it belongs to no click.
    public mutating func heard(at seconds: Double) -> Double? {
        expire(before: seconds - window)
        // The latest click before the sound caused it; older ones still waiting were never heard.
        guard let index = waiting.lastIndex(where: { $0 <= seconds }) else {
            strays += 1
            return nil
        }
        let click = waiting[index]
        missed += index
        waiting.removeFirst(index + 1)
        return seconds - click
    }

    /// Clicks older than `time` can no longer be heard.
    public mutating func expire(before time: Double) {
        let old = waiting.prefix { $0 < time }.count
        missed += old
        waiting.removeFirst(old)
    }
}

/// A summary of many measurements of the same delay.
public struct Spread: Sendable, Equatable {
    public var count: Int
    public var median: Double
    /// The 10th and 90th percentiles: how far apart most readings are.
    public var low: Double
    public var high: Double
    /// How fast the delay creeps over time, in seconds per minute. Two audio clocks that disagree
    /// (a microphone and speakers on separate devices) show up here.
    public var driftPerMinute: Double

    /// `samples` are (when, value) pairs, both in seconds.
    public init?(_ samples: [(time: Double, value: Double)]) {
        guard !samples.isEmpty else { return nil }
        let sorted = samples.map(\.value).sorted()
        func percentile(_ p: Double) -> Double {
            sorted[min(sorted.count - 1, Int((Double(sorted.count - 1) * p).rounded()))]
        }
        count = samples.count
        median = percentile(0.5)
        low = percentile(0.1)
        high = percentile(0.9)

        // Least-squares slope of value against time.
        let n = Double(samples.count)
        let meanT = samples.reduce(0) { $0 + $1.time } / n
        let meanV = samples.reduce(0) { $0 + $1.value } / n
        var num = 0.0
        var den = 0.0
        for s in samples {
            num += (s.time - meanT) * (s.value - meanV)
            den += (s.time - meanT) * (s.time - meanT)
        }
        driftPerMinute = den > 0 ? num / den * 60 : 0
    }

    public var width: Double { high - low }
}
