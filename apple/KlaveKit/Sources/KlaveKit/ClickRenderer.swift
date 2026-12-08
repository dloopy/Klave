import AVFoundation
import Synchronization

/// Plays the click by writing it straight into the audio output, sample by sample.
///
/// There is no timer and no look-ahead: the audio hardware asks for each buffer, and the click lands
/// on the exact sample its beat falls on. That makes the hardware the clock, which is the point of
/// going native. Each click it plays is reported, with its time, through `clicks`.
public final class ClickRenderer: @unchecked Sendable {
    public let sampleRate: Double
    public let beatsPerBar: Int

    /// Clicks as they are written into the output: sample, system time, and whether it is beat one.
    public let clicks = EventRing(capacity: 2048)
    /// Times the hardware skipped samples (the timeline jumped), so a click may have been lost.
    public let glitches = Atomic<Int>(0)
    /// Frames in the last buffer the hardware asked for.
    public let bufferFrames = Atomic<Int>(0)

    private let pendingTempo = Atomic<Int>(0)
    private let downVoice: UnsafeMutableBufferPointer<Float>
    private let beatVoice: UnsafeMutableBufferPointer<Float>
    private let startBpm: Double

    // Touched only on the audio thread.
    private var grid: BeatGrid?
    private var nextBeat = 0
    private var voice: UnsafeMutableBufferPointer<Float>?
    private var voicePosition = 0
    private var expectedSample: Int64?

    public init(bpm: Int, sampleRate: Double, beatsPerBar: Int = 4) {
        self.sampleRate = sampleRate
        self.beatsPerBar = beatsPerBar
        startBpm = Double(bpm)
        downVoice = Self.copy(ClickVoice.render(.down, sampleRate: sampleRate))
        beatVoice = Self.copy(ClickVoice.render(.beat, sampleRate: sampleRate))
    }

    deinit {
        downVoice.deallocate()
        beatVoice.deallocate()
    }

    /// Asks for a new tempo. It starts on the next beat, as in the web engine.
    public func setTempo(_ bpm: Int) {
        pendingTempo.store(bpm, ordering: .relaxed)
    }

    /// Writes `frames` samples into `out`. `startSample` is the first one's place on the output
    /// timeline and `seconds` its time on the system clock.
    public func render(into out: UnsafeMutablePointer<Float>, frames: Int, startSample: Int64, seconds: Double) {
        bufferFrames.store(frames, ordering: .relaxed)
        if let expected = expectedSample, expected != startSample {
            glitches.add(1, ordering: .relaxed)
        }
        expectedSample = startSample + Int64(frames)

        // The first beat sounds a few milliseconds after the first buffer.
        if grid == nil {
            grid = BeatGrid(bpm: startBpm, sampleRate: sampleRate, startSample: Double(startSample) + sampleRate * 0.02)
            nextBeat = 0
        }
        var grid = self.grid!
        let tempo = pendingTempo.exchange(0, ordering: .relaxed)
        if tempo > 0, Double(tempo) != grid.bpm {
            grid.setTempo(Double(tempo), fromBeat: nextBeat)
        }
        // After a stall, step over the beats that were missed instead of firing them late.
        if grid.sample(ofBeat: nextBeat) < startSample {
            nextBeat = grid.firstBeat(atOrAfter: startSample)
        }

        var cursor = 0
        while true {
            let beatSample = grid.sample(ofBeat: nextBeat)
            let offset = Int(min(beatSample - startSample, Int64(frames)))
            play(into: out, from: cursor, to: offset)
            cursor = offset
            if offset >= frames { break }

            let accent = nextBeat % beatsPerBar == 0
            voice = accent ? downVoice : beatVoice
            voicePosition = 0
            clicks.push(AudioEvent(sample: beatSample, seconds: seconds + Double(offset) / sampleRate, accent: accent))
            nextBeat += 1
        }
        self.grid = grid
    }

    // Copies the sounding click into out[from..<to], or silence once it has finished.
    private func play(into out: UnsafeMutablePointer<Float>, from: Int, to: Int) {
        guard from < to else { return }
        var i = from
        if let voice {
            let n = min(to - from, voice.count - voicePosition)
            for k in 0..<n { out[i + k] = voice[voicePosition + k] }
            voicePosition += n
            i += n
            if voicePosition >= voice.count { self.voice = nil }
        }
        while i < to {
            out[i] = 0
            i += 1
        }
    }

    /// A source node for an AVAudioEngine, mono at this renderer's sample rate.
    public func makeNode() -> AVAudioSourceNode {
        let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1)!
        return AVAudioSourceNode(format: format) { [self] isSilence, timestamp, frameCount, bufferList in
            let time = timestamp.pointee
            let buffers = UnsafeMutableAudioBufferListPointer(bufferList)
            guard let data = buffers[0].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            render(into: data, frames: Int(frameCount), startSample: Int64(time.mSampleTime), seconds: systemSeconds(time))
            isSilence.pointee = false
            return noErr
        }
    }

    private static func copy(_ samples: [Float]) -> UnsafeMutableBufferPointer<Float> {
        let buffer = UnsafeMutableBufferPointer<Float>.allocate(capacity: samples.count)
        _ = buffer.initialize(from: samples)
        return buffer
    }
}

/// The system-clock time of an audio timestamp, or now if the hardware gave none.
func systemSeconds(_ time: AudioTimeStamp) -> Double {
    let host = time.mFlags.contains(.hostTimeValid) ? time.mHostTime : mach_absolute_time()
    return AVAudioTime.seconds(forHostTime: host)
}
