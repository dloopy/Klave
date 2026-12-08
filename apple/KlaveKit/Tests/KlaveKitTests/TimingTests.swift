import AVFoundation
import Testing
@testable import KlaveKit

@Suite struct BeatGridTests {
    @Test func beatsNeverDrift() {
        // 7 ms of tempo error per beat would be easy to miss over 4 beats and impossible over 10,000.
        let grid = BeatGrid(bpm: 133, sampleRate: 48_000)
        let exact = 10_000 * 48_000 * 60 / 133.0
        #expect(abs(Double(grid.sample(ofBeat: 10_000)) - exact) <= 0.5)
    }

    @Test func firstBeatAtOrAfterFindsTheBoundary() {
        let grid = BeatGrid(bpm: 97, sampleRate: 44_100, startSample: 123.4)
        for beat in 0..<500 {
            let s = grid.sample(ofBeat: beat)
            #expect(grid.firstBeat(atOrAfter: s) == beat)
            #expect(grid.firstBeat(atOrAfter: s + 1) == beat + 1)
        }
    }

    @Test func tempoChangeKeepsItsBeatInPlace() {
        var grid = BeatGrid(bpm: 120, sampleRate: 48_000)
        let before = grid.sample(ofBeat: 8)
        grid.setTempo(60, fromBeat: 8)
        #expect(grid.sample(ofBeat: 8) == before)
        #expect(grid.sample(ofBeat: 9) - before == 48_000)
    }
}

@Suite struct ClickRendererTests {
    /// Renders `seconds` of audio in buffers of `frames`, and returns the samples and the reported clicks.
    func run(_ renderer: ClickRenderer, seconds: Double, frames: Int, skip: Range<Int64>? = nil, tempoAt: (Int64, Int)? = nil) -> ([Float], [AudioEvent]) {
        let total = Int(seconds * renderer.sampleRate)
        var out = [Float](repeating: 0, count: total)
        var start: Int64 = 0
        while start < Int64(total) {
            if let tempoAt, start >= tempoAt.0, start - Int64(frames) < tempoAt.0 { renderer.setTempo(tempoAt.1) }
            if let skip, skip.contains(start) { start = skip.upperBound; continue }
            let n = min(frames, total - Int(start))
            out.withUnsafeMutableBufferPointer { buffer in
                renderer.render(into: buffer.baseAddress! + Int(start), frames: n, startSample: start, seconds: Double(start) / renderer.sampleRate)
            }
            start += Int64(n)
        }
        var events: [AudioEvent] = []
        renderer.clicks.drain { events.append($0) }
        return (out, events)
    }

    @Test(arguments: [64, 256, 441, 1024])
    func clicksLandOnTheirExactSample(frames: Int) {
        let renderer = ClickRenderer(bpm: 137, sampleRate: 44_100)
        let (out, events) = run(renderer, seconds: 20, frames: frames)
        let grid = BeatGrid(bpm: 137, sampleRate: 44_100, startSample: 44_100 * 0.02)
        #expect(events.count == grid.firstBeat(atOrAfter: Int64(out.count)))
        for (beat, event) in events.enumerated() {
            #expect(event.sample == grid.sample(ofBeat: beat))
            #expect(event.accent == (beat % 4 == 0))
            // The click starts on that sample: silence just before it, sound on it.
            #expect(out[Int(event.sample) - 1] == 0)
            #expect(out[Int(event.sample) + 2] != 0)
        }
        // Whatever the buffer size, the audio is identical.
        let (reference, _) = run(ClickRenderer(bpm: 137, sampleRate: 44_100), seconds: 20, frames: 4096)
        #expect(out == reference)
    }

    @Test func tempoChangesOnTheNextBeat() {
        let renderer = ClickRenderer(bpm: 60, sampleRate: 48_000)
        let (_, events) = run(renderer, seconds: 8, frames: 256, tempoAt: (Int64(48_000 * 2.5), 120))
        let gaps = zip(events.dropFirst(), events).map { $0.sample - $1.sample }
        #expect(gaps.prefix(3).allSatisfy { $0 == 48_000 })
        #expect(gaps.dropFirst(3).allSatisfy { $0 == 24_000 })
    }

    @Test func aStallStepsOverMissedBeatsAndIsCounted() {
        let renderer = ClickRenderer(bpm: 120, sampleRate: 48_000)
        // The hardware loses a second and a half, from 1 s to 2.5 s.
        let (_, events) = run(renderer, seconds: 5, frames: 512, skip: 48_128 ..< 120_064)
        #expect(renderer.glitches.load(ordering: .relaxed) == 1)
        #expect(events.allSatisfy { !(48_128 ..< 120_064).contains($0.sample) })
        // Nothing is played late: every click is still on the grid.
        let grid = BeatGrid(bpm: 120, sampleRate: 48_000, startSample: 960)
        #expect(events.allSatisfy { grid.sample(ofBeat: grid.firstBeat(atOrAfter: $0.sample)) == $0.sample })
    }

    @Test func playsThroughAnAudioEngine() throws {
        // The same node the app uses, rendered offline instead of to a speaker.
        let engine = AVAudioEngine()
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
        try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 512)
        let renderer = ClickRenderer(bpm: 120, sampleRate: 48_000)
        let node = renderer.makeNode()
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        try engine.start()
        let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 512)!
        var rendered: [Float] = []
        while rendered.count < 48_000 * 3 {
            #expect(try engine.renderOffline(512, to: buffer) == .success)
            rendered += UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength))
        }
        engine.stop()
        var events: [AudioEvent] = []
        renderer.clicks.drain { events.append($0) }
        #expect(events.map(\.sample) == [960, 24_960, 48_960, 72_960, 96_960, 120_960])
        for event in events {
            #expect(rendered[Int(event.sample) - 1] == 0)
            #expect(abs(rendered[Int(event.sample) + 10]) > 0.01)
        }
    }
}

@Suite struct OnsetDetectorTests {
    @Test func findsEachClickWithinAFewSamples() {
        let sr = 48_000.0
        let click = ClickVoice.render(.beat, sampleRate: sr)
        var rand = Mulberry32(seed: 9)
        // Room noise at -50 dBFS, with a click every 0.5 s at three levels down to -30 dB.
        var signal = (0..<Int(sr * 6)).map { _ in Float(rand.next() * 2 - 1) * 0.003 }
        var placed: [Int64] = []
        for (k, at) in stride(from: 12_345, to: signal.count - 4_000, by: 24_000).enumerated() {
            let gain: Float = [1, 0.2, 0.03][k % 3]
            for (i, x) in click.enumerated() { signal[at + i] += x * gain }
            placed.append(Int64(at))
        }
        var detector = OnsetDetector(sampleRate: sr)
        var found: [Int64] = []
        signal.withUnsafeBufferPointer { all in
            for start in stride(from: 0, to: all.count, by: 240) {
                let part = UnsafeBufferPointer(rebasing: all[start..<min(start + 240, all.count)])
                detector.process(part, startSample: Int64(start)) { found.append($0) }
            }
        }
        #expect(found.count == placed.count)
        for (f, p) in zip(found, placed) {
            #expect(f >= p && f - p <= 24, "found \(f - p) samples after the click") // within 0.5 ms
        }
    }
}

@Suite struct LatencyTests {
    @Test func pairsEachSoundWithItsClick() {
        var m = LatencyMatcher()
        m.played(at: 1.0)
        m.played(at: 2.0)
        #expect(m.heard(at: 0.5) == nil)           // before any click: a stray
        #expect(abs(m.heard(at: 2.021)! - 0.021) < 1e-9) // click at 1.0 was never heard
        m.played(at: 3.0)
        #expect(abs(m.heard(at: 3.02)! - 0.02) < 1e-9)
        #expect(m.heard(at: 3.1) == nil)           // the click was already heard
        #expect(m.missed == 1)
        #expect(m.strays == 2)
    }

    @Test func spreadReportsMedianPercentilesAndDrift() {
        // 20 ms, creeping up 0.1 ms a minute, with readings 0.2 ms either side.
        let samples: [(time: Double, value: Double)] = (0..<600).map { (i: Int) -> (time: Double, value: Double) in
            let t = Double(i)
            let wobble: Double = i % 2 == 0 ? 0.0002 : -0.0002
            return (time: t, value: 0.020 + 0.0001 * t / 60 + wobble)
        }
        let s = Spread(samples)!
        #expect(abs(s.median - 0.0205) < 0.0003)
        #expect(abs(s.driftPerMinute - 0.0001) < 0.000_01)
        #expect(s.width > 0.0004 && s.width < 0.0015)
    }
}

@Suite struct EventRingTests {
    @Test func keepsOrderAndCountsWhatOverflows() {
        let ring = EventRing(capacity: 4)
        for i in 0..<6 { ring.push(AudioEvent(sample: Int64(i), seconds: 0)) }
        var got: [Int64] = []
        ring.drain { got.append($0.sample) }
        #expect(got == [0, 1, 2, 3])
        #expect(ring.lostCount == 2)
        ring.push(AudioEvent(sample: 9, seconds: 0))
        ring.drain { got.append($0.sample) }
        #expect(got.last == 9)
    }
}
