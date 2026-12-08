import KlaveKit
import SwiftUI

/// The timing test. A plain instrument panel, not the Klave design: it is here to measure.
struct LabView: View {
    @State private var lab = TimingLab()
    @State private var copied = false

    var body: some View {
        Form {
            Section {
                Text("Speaker on, phone flat on a table, quiet room. Let it run for a minute.")
                    .foregroundStyle(.secondary)
                Button(lab.running ? "Stop" : "Start") {
                    if lab.running { lab.stop() } else { Task { await lab.start() } }
                }
                .font(.headline)
                Stepper("Tempo \(lab.bpm)", value: $lab.bpm, in: 30...240, step: 10)
                Toggle("Load the screen", isOn: $lab.loadsScreen)
                if let problem = lab.problem {
                    Text(problem).foregroundStyle(.red)
                }
            }

            let r = lab.readings
            Section("Speaker to microphone") {
                row("Measured", r.roundTrip.map { ms($0.median) } ?? "–")
                row("Spread, 10–90%", r.roundTrip.map { "\(ms($0.low)) – \(ms($0.high))" } ?? "–")
                row("Creep per minute", r.roundTrip.map { ms($0.driftPerMinute) } ?? "–")
                row("System says", ms(r.reportedRoundTrip))
                row("Difference", r.roundTrip.map { ms($0.median - r.reportedRoundTrip) } ?? "–")
                row("Heard", "\(r.heard) of \(r.played) · \(r.strays) strays")
                row("Microphone peak", r.listening ? String(format: "%.0f dBFS", 20 * log10(max(r.inputPeak, 1e-5))) : "off")
            }

            Section("Clock") {
                row("Timestamp jitter", r.timestampJitter.map { String(format: "%.1f µs", $0 * 1e6) } ?? "–")
                row("Audio vs system clock", r.clockOffsetPPM.map { String(format: "%+.1f ppm", $0) } ?? "–")
                row("Glitches out / in", "\(r.outputGlitches) / \(r.inputGlitches)")
                row("Restarts", "\(r.restarts)")
            }

            Section("Hardware") {
                row("Output", "\(r.outputName) · \(Int(r.sampleRate)) Hz · \(r.outputFrames)")
                row("Input", "\(r.inputName) · \(Int(r.inputSampleRate)) Hz · \(r.inputFrames)")
                row("Output latency", ms(r.sessionOutputLatency ?? r.outputLatency))
                row("Input latency", ms(r.sessionInputLatency ?? r.inputLatency))
                if let io = r.ioBufferDuration { row("Buffer", ms(io)) }
            }

            Section {
                Button(copied ? "Copied" : "Copy report") {
                    copy(lab.report())
                    copied = true
                }
            }
        }
        .formStyle(.grouped)
        .monospacedDigit()
        #if os(macOS)
        .frame(width: 460, height: 760)
        #endif
    }

    private func row(_ label: String, _ value: String) -> some View {
        LabeledContent(label, value: value)
    }

    private func ms(_ seconds: Double) -> String {
        String(format: "%.2f ms", seconds * 1000)
    }

    private func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }
}
