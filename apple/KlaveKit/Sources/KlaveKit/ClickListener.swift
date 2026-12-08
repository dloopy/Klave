import AVFoundation
import Synchronization

/// Listens to the microphone inside the audio callback and reports each sharp sound it hears,
/// with its time on the system clock, through `onsets`.
public final class ClickListener: @unchecked Sendable {
    public let sampleRate: Double

    public let onsets = EventRing(capacity: 2048)
    public let glitches = Atomic<Int>(0)
    public let bufferFrames = Atomic<Int>(0)
    private let peak = Atomic<UInt32>(0)

    // Touched only on the audio thread.
    private var detector: OnsetDetector
    private var expectedSample: Int64?

    public init(sampleRate: Double) {
        self.sampleRate = sampleRate
        detector = OnsetDetector(sampleRate: sampleRate)
    }

    public func listen(_ samples: UnsafeBufferPointer<Float>, startSample: Int64, seconds: Double) {
        bufferFrames.store(samples.count, ordering: .relaxed)
        if let expected = expectedSample, expected != startSample {
            glitches.add(1, ordering: .relaxed)
        }
        expectedSample = startSample + Int64(samples.count)

        var loudest = Float(bitPattern: peak.load(ordering: .relaxed))
        for x in samples { loudest = max(loudest, abs(x)) }
        peak.store(loudest.bitPattern, ordering: .relaxed)

        detector.process(samples, startSample: startSample) { sample in
            let at = seconds + Double(sample - startSample) / sampleRate
            onsets.push(AudioEvent(sample: sample, seconds: at))
        }
    }

    /// The loudest sample heard since the last call, from 0 to 1.
    public func takePeak() -> Float {
        Float(bitPattern: peak.exchange(0, ordering: .relaxed))
    }

    /// A sink node to connect after the engine's input node, in `format`. Only the first channel is used.
    public func makeNode() -> AVAudioSinkNode {
        AVAudioSinkNode { [self] timestamp, frameCount, bufferList in
            let time = timestamp.pointee
            let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: bufferList))
            guard let data = buffers[0].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            listen(UnsafeBufferPointer(start: data, count: Int(frameCount)), startSample: Int64(time.mSampleTime), seconds: systemSeconds(time))
            return noErr
        }
    }
}
