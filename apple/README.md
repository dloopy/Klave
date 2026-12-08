# Klave for iPhone and Mac

The native Klave starts here. The web app in `../src` stays the reference: what it does, the
native one must do identically, and the tests here check that.

```
apple/
├── Klave.xcodeproj    open this in Xcode
├── KlaveKit/          the audio core, a Swift package with no UI (`swift test` runs it)
└── KlaveLab/          the timing test app, for iPhone and Mac
```

## The timing test

Pocket judges a bassist to the millisecond, so before any of Klave is drawn this checks that
the hardware can be trusted for that:

- **The click lands on its exact sample.** It is written straight into the output buffer that
  the audio hardware asks for. There is no timer, so nothing on screen can delay it. "Load the
  screen" keeps the main thread busy 80% of the time to show this.
- **Speaker to microphone, measured.** The app listens for its own click and times each one
  coming back. It shows that number next to what the system reports, because Pocket has to know
  the real figure.
- **The clocks agree.** It checks how steadily the hardware's timestamps follow its samples, and
  whether the output and input drift apart over a minute.
- **It keeps going when the screen locks.** Background audio is on.

### Running it on your iPhone

1. Open `apple/Klave.xcodeproj` in Xcode.
2. Select the **KlaveLab** target → *Signing & Capabilities* → *Team*: choose your Personal Team
   (your Apple Account). If the bundle identifier is refused, change `com.danisosa.klave.lab` to
   anything unique.
3. Connect the iPhone with a cable and pick it at the top of the window. Turn on **Developer
   Mode** when the phone asks (Settings → Privacy & Security), and let it restart.
4. Press ⌘R. The first time, trust your developer profile on the phone: Settings → General →
   VPN & Device Management.
5. Put the phone flat on a table with the volume around half, press **Start**, allow the
   microphone, and let it run for a minute at 60.
6. Press **Copy report** and paste it into the conversation.

On a Mac, pick **My Mac** as the destination instead. Use the built-in speakers and microphone, or
an audio interface with a microphone in front of its speaker.

### How to read it

| Reading | Good |
| --- | --- |
| Heard | close to all of Played |
| Spread, 10–90% | under 1 ms |
| Creep per minute | about 0 on iPhone. On a Mac with separate input and output devices it may not be, and Pocket would have to follow it |
| Difference | the correction Pocket needs. It only has to be the same every time |
| Glitches | 0, also with *Load the screen* on |
| Timestamp jitter | a few tens of µs at most |

This measures the speaker and the built-in microphone. A bass through a line input or headphones
has a different path, and that gets tested when Pocket is ported.

## KlaveKit

| File | What it is |
| --- | --- |
| `BeatGrid` | where each beat falls, in samples, with tempo changes on the beat |
| `ClickRenderer` | writes the click into the output buffer and reports each one played |
| `ClickListener` | listens to the input and reports each sound it hears |
| `OnsetDetector` | finds where a sharp sound starts |
| `EventRing` | passes events from the audio thread to the screen without locks |
| `Latency` | pairs clicks with what was heard and summarises the delay |
| `ClickVoice` | the studio click, ported from `src/engine/voices.js` |
| `TimingLab` | sets up the audio session and engine, and collects the readings |

Rules for anything in `KlaveKit` that runs on the audio thread: no allocation, no locks, no
`async`, and nothing isolated to the main actor.
