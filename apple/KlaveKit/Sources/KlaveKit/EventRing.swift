import Synchronization

/// A moment the audio thread wants the screen to know about: a click it played or a sound it heard.
public struct AudioEvent: Sendable, Equatable {
    /// The sample it happened on, on the timeline of the side that saw it (output or input).
    public var sample: Int64
    /// The same moment on the system clock, in seconds, so output and input can be compared.
    public var seconds: Double
    public var accent: Bool

    public init(sample: Int64, seconds: Double, accent: Bool = false) {
        self.sample = sample
        self.seconds = seconds
        self.accent = accent
    }
}

/// A fixed ring that one thread writes and another reads, with no locks and no allocation:
/// how the audio thread hands events to the screen.
public final class EventRing: @unchecked Sendable {
    public let capacity: Int
    private let storage: UnsafeMutablePointer<AudioEvent>
    private let written = Atomic<Int>(0)
    private let read = Atomic<Int>(0)
    private let lost = Atomic<Int>(0)

    public init(capacity: Int) {
        precondition(capacity > 0)
        self.capacity = capacity
        storage = .allocate(capacity: capacity)
        storage.initialize(repeating: AudioEvent(sample: 0, seconds: 0), count: capacity)
    }

    deinit { storage.deallocate() }

    /// Writer side. If the reader has fallen a whole ring behind, the event is counted as lost.
    public func push(_ event: AudioEvent) {
        let w = written.load(ordering: .relaxed)
        if w - read.load(ordering: .acquiring) >= capacity {
            lost.add(1, ordering: .relaxed)
            return
        }
        storage[w % capacity] = event
        written.store(w + 1, ordering: .releasing)
    }

    /// Reader side: hands over everything written since the last drain, oldest first.
    public func drain(_ body: (AudioEvent) -> Void) {
        let w = written.load(ordering: .acquiring)
        var r = read.load(ordering: .relaxed)
        while r < w {
            body(storage[r % capacity])
            r += 1
        }
        read.store(r, ordering: .releasing)
    }

    public var lostCount: Int { lost.load(ordering: .relaxed) }
}
