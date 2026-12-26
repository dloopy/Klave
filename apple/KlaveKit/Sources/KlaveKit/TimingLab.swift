import AVFoundation
import CoreAudio
import Observation

/// What the timing test has measured so far.
public struct LabReadings: Sendable, Equatable {
    public var sampleRate = 0.0
    public var inputSampleRate = 0.0
    public var outputFrames = 0
    public var inputFrames = 0
    public var outputGlitches = 0
    public var inputGlitches = 0
    public var lostEvents = 0

    /// Clicks played, and how many the microphone heard back.
    public var played = 0
    public var heard = 0
    public var missed = 0
    public var strays = 0
    /// From a click leaving the app to the microphone hearing it, as measured.
    public var roundTrip: Spread?

    /// How evenly the hardware's timestamps follow its samples (standard deviation, seconds),
    /// and how far the audio clock runs from the system clock, in parts per million.
    public var timestampJitter: Double?
    public var clockOffsetPPM: Double?

    /// The delays the system reports.
    public var outputLatency = 0.0
    public var inputLatency = 0.0
    public var sessionOutputLatency: Double?
    public var sessionInputLatency: Double?
    public var ioBufferDuration: Double?

    public var outputName = ""
    public var inputName = ""
    public var inputPeak: Float = 0
    public var listening = false
    public var restarts = 0

    /// What the system says the round trip should be.
    public var reportedRoundTrip: Double {
        (sessionOutputLatency ?? outputLatency) + (sessionInputLatency ?? inputLatency)
    }

    public init() {}
}

/// Plays a click, listens for it through the microphone, and measures the delay between them.
///
/// This is the first test of Klave on iPhone and Mac: it shows whether the hardware keeps exact time,
/// what the real delay from speaker to microphone is, and how far that is from what the system reports.
/// Pocket depends on that number.
@MainActor @Observable
public final class TimingLab {
    public private(set) var readings = LabReadings()
    public private(set) var running = false
    public private(set) var problem: String?

    /// Tempo while running; a change lands on the next beat.
    public var bpm = 60 {
        didSet {
            bpm = min(240, max(30, bpm))
            renderer?.setTempo(bpm)
        }
    }

    /// Keeps the main thread busy most of the time, to show that the click does not depend on it.
    public var loadsScreen = false

    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var renderer: ClickRenderer?
    @ObservationIgnored private var listener: ClickListener?
    @ObservationIgnored private var matcher = LatencyMatcher()
    @ObservationIgnored private var roundTrips: [(time: Double, value: Double)] = []
    @ObservationIgnored private var drifts: [(seconds: Double, ratio: Double)] = []
    @ObservationIgnored private var heard = 0
    @ObservationIgnored private var lastClick: AudioEvent?
    @ObservationIgnored private var started = 0.0
    @ObservationIgnored private var poll: Task<Void, Never>?
    @ObservationIgnored private var changeObserver: NSObjectProtocol?
    /// Counts the starts and stops, so a start that had to wait knows whether it is still wanted.
    @ObservationIgnored private var attempt = 0

    public init() {}

    public func start() async {
        guard !running else { return }
        problem = nil
        attempt += 1
        let mine = attempt
        let micAllowed = await Self.requestMicrophone()
        // While the system was asking, the player may have pressed again, or stopped.
        guard mine == attempt, !running else { return }
        do {
            try configureSession()
            try startEngine(listening: micAllowed)
        } catch {
            problem = "Audio would not start: \(error.localizedDescription)"
            teardown()
            return
        }
        if !micAllowed { problem = "Microphone not allowed: the click plays, but nothing is measured." }
        running = true
        poll = Task { [weak self] in
            while !Task.isCancelled {
                self?.collect()
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    public func stop() {
        attempt += 1
        teardown()
        running = false
    }

    // MARK: - Audio

    private func configureSession() throws {
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        // Measurement mode turns off the voice processing a call would want: no gain riding, no
        // echo cancelling. Exactly what timing needs.
        try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .allowBluetoothA2DP])
        try session.setPreferredSampleRate(48_000)
        try session.setPreferredIOBufferDuration(0.005)
        try session.setActive(true)
        #endif
    }

    private func startEngine(listening: Bool) throws {
        let engine = AVAudioEngine()
        let sampleRate = engine.outputNode.outputFormat(forBus: 0).sampleRate
        guard sampleRate > 0 else { throw LabError.noOutput }

        let renderer = ClickRenderer(bpm: bpm, sampleRate: sampleRate)
        let source = renderer.makeNode()
        engine.attach(source)
        engine.connect(source, to: engine.mainMixerNode, format: AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1))

        var listener: ClickListener?
        if listening {
            let format = engine.inputNode.outputFormat(forBus: 0)
            if format.sampleRate > 0, format.channelCount > 0 {
                let l = ClickListener(sampleRate: format.sampleRate)
                let sink = l.makeNode()
                engine.attach(sink)
                engine.connect(engine.inputNode, to: sink, format: format)
                listener = l
            }
        }

        engine.prepare()
        try engine.start()

        self.engine = engine
        self.renderer = renderer
        self.listener = listener
        matcher = LatencyMatcher()
        roundTrips = []
        drifts = []
        heard = 0
        lastClick = nil
        started = Self.now()
        let restarts = readings.restarts
        readings = LabReadings()
        readings.restarts = restarts
        readings.listening = listener != nil

        // A new route (headphones in, a different interface) rebuilds the engine. Start over on it.
        changeObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.restart() }
        }
    }

    private func restart() {
        guard running else { return }
        teardown()
        readings.restarts += 1
        running = false
        Task { await start() }
    }

    private func teardown() {
        poll?.cancel()
        poll = nil
        if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
        changeObserver = nil
        engine?.stop()
        engine = nil
        renderer = nil
        listener = nil
    }

    // MARK: - Measuring

    private func collect() {
        guard let renderer, let engine else { return }
        if loadsScreen {
            let until = Self.now() + 0.08
            while Self.now() < until {} // hold the main thread for 80 of every 100 ms
        }

        var r = readings
        let rate = renderer.sampleRate
        renderer.clicks.drain { click in
            r.played += 1
            matcher.played(at: click.seconds)
            if let last = lastClick {
                // How far the system clock moved, against how far the samples moved.
                let samples = Double(click.sample - last.sample) / rate
                let gap = (click.seconds - last.seconds) - samples
                drifts.append((gap, gap / samples))
            }
            lastClick = click
        }
        if let listener {
            listener.onsets.drain { sound in
                if let delay = matcher.heard(at: sound.seconds) {
                    roundTrips.append((sound.seconds - started, delay))
                    heard += 1
                }
            }
            matcher.expire(before: Self.now() - matcher.window)
            r.inputSampleRate = listener.sampleRate
            r.inputFrames = listener.bufferFrames.load(ordering: .relaxed)
            r.inputGlitches = listener.glitches.load(ordering: .relaxed)
            r.inputPeak = listener.takePeak()
            r.lostEvents = listener.onsets.lostCount
        }
        if roundTrips.count > 600 { roundTrips.removeFirst(roundTrips.count - 600) }
        if drifts.count > 600 { drifts.removeFirst(drifts.count - 600) }

        r.heard = heard
        r.missed = matcher.missed
        r.strays = matcher.strays
        r.roundTrip = Spread(roundTrips)
        r.sampleRate = rate
        r.outputFrames = renderer.bufferFrames.load(ordering: .relaxed)
        r.outputGlitches = renderer.glitches.load(ordering: .relaxed)
        r.lostEvents += renderer.clicks.lostCount
        if drifts.count > 2 {
            let n = Double(drifts.count)
            let mean = drifts.reduce(0) { $0 + $1.seconds } / n
            let variance = drifts.reduce(0) { $0 + ($1.seconds - mean) * ($1.seconds - mean) } / (n - 1)
            r.timestampJitter = variance.squareRoot()
            r.clockOffsetPPM = drifts.reduce(0) { $0 + $1.ratio } / n * 1_000_000
        }
        r.outputLatency = engine.outputNode.presentationLatency
        r.inputLatency = r.listening ? engine.inputNode.presentationLatency : 0
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        r.sessionOutputLatency = session.outputLatency
        r.sessionInputLatency = r.listening ? session.inputLatency : nil
        r.ioBufferDuration = session.ioBufferDuration
        r.outputName = session.currentRoute.outputs.map(\.portName).joined(separator: ", ")
        r.inputName = session.currentRoute.inputs.map(\.portName).joined(separator: ", ")
        #else
        r.outputName = Self.defaultDeviceName(kAudioHardwarePropertyDefaultOutputDevice)
        r.inputName = Self.defaultDeviceName(kAudioHardwarePropertyDefaultInputDevice)
        #endif
        readings = r
    }

    /// A plain-text summary to paste into a conversation or a note.
    public func report() -> String {
        let r = readings
        func ms(_ s: Double?) -> String { s.map { String(format: "%.2f ms", $0 * 1000) } ?? "–" }
        var lines = [
            "Klave timing test · \(Self.platform) · \(Date().formatted(date: .abbreviated, time: .shortened))",
            "Output: \(r.outputName) · \(Int(r.sampleRate)) Hz · \(r.outputFrames) frames",
            "Input: \(r.inputName) · \(Int(r.inputSampleRate)) Hz · \(r.inputFrames) frames",
            "Tempo \(bpm) · played \(r.played) · heard \(r.heard) · missed \(r.missed) · strays \(r.strays)",
        ]
        if let rt = r.roundTrip {
            lines.append("Round trip measured: median \(ms(rt.median)), 10–90% \(ms(rt.low))–\(ms(rt.high)), drift \(ms(rt.driftPerMinute))/min")
        }
        lines.append("Reported: output \(ms(r.outputLatency)) input \(ms(r.inputLatency))"
            + (r.sessionOutputLatency.map { " · session out \(ms($0)) in \(ms(r.sessionInputLatency)) buffer \(ms(r.ioBufferDuration))" } ?? "")
            + " · sum \(ms(r.reportedRoundTrip))")
        if let rt = r.roundTrip { lines.append("Measured − reported: \(ms(rt.median - r.reportedRoundTrip))") }
        lines.append("Glitches out \(r.outputGlitches) in \(r.inputGlitches) · lost events \(r.lostEvents) · restarts \(r.restarts)")
        if let j = r.timestampJitter, let p = r.clockOffsetPPM {
            lines.append(String(format: "Timestamp jitter %.1f µs · audio clock vs system %+.1f ppm", j * 1e6, p))
        }
        lines.append("Screen load: \(loadsScreen ? "on" : "off")")
        return lines.joined(separator: "\n")
    }

    // MARK: - Platform

    private static func now() -> Double { AVAudioTime.seconds(forHostTime: mach_absolute_time()) }

    private static func requestMicrophone() async -> Bool {
        #if os(iOS)
        await AVAudioApplication.requestRecordPermission()
        #else
        await AVCaptureDevice.requestAccess(for: .audio)
        #endif
    }

    private static var platform: String {
        #if os(iOS)
        "iPhone"
        #else
        "Mac"
        #endif
    }

    #if os(macOS)
    private static func defaultDeviceName(_ selector: AudioObjectPropertySelector) -> String {
        var device = AudioObjectID(0)
        var size = UInt32(MemoryLayout<AudioObjectID>.size)
        var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &device) == noErr else { return "?" }
        var name: Unmanaged<CFString>?
        size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        address.mSelector = kAudioObjectPropertyName
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &name) == noErr, let name else { return "?" }
        return name.takeRetainedValue() as String
    }
    #endif
}

enum LabError: LocalizedError {
    case noOutput
    var errorDescription: String? { "there is no audio output" }
}
