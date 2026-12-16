# abuzar0013_spacedive (Spacedive) - source analysis

Basis: shallow clone, read-only. Paths relative to `Sources/Spacedive/` unless noted. Tags: VERIFIED = source seen; INFERRED; UNKNOWN.

## 1. Stack, deps, licence
- VERIFIED Swift 5.9 tools, macOS 14+ only, single executable target + Swift Testing target (`Package.swift`). Zero third-party packages (no `dependencies:`). ~4.5k lines, 19 files.
- VERIFIED Frameworks used: AppKit, SwiftUI, AVFoundation, Speech, ScreenCaptureKit, Vision, ApplicationServices (AX), Carbon hotkey, Security (Keychain).
- VERIFIED Licence: MIT (`LICENSE`). Code is copyable with notice retained.

## 2. Entry point and init trace
- VERIFIED `App.swift` `@main enum Main` -> `AppDelegate` (accessory app, no dock icon) -> `applicationDidFinishLaunching`: registers defaults, status-bar item, global `HotKey`, then `begin()`.
- VERIFIED `begin()` order: API key present (`Settings.apiKey`, Keychain) -> `Permissions.allGranted` -> `agent.start()`. `Agent.start` -> `watchUser()` (Esc/mouse monitors) -> `startMic()` -> `connect()` (`LiveClient.connect`).

## 3. Voice / audio flow
- VERIFIED Always-open mic during a "call": `AudioIO.swift` AVAudioEngine, voice-processing (echo cancel) input, 16 kHz PCM16 out via `AVAudioConverter`; playback 24 kHz.
- VERIFIED Local gating: `SpeechDetector` (energy threshold) + `MicGate` send audio only when sound, plus keep-alive silence (`transmit` in Agent). Server VAD also configured (`LiveClient.setupMessage`: start LOW / end HIGH sensitivity, 500 ms silence).
- VERIFIED Wake word "Hey Juno": `WakeWord.swift` `SFSpeechRecognizer` with `requiresOnDeviceRecognition = true`; locale must support on-device. Pre-roll audio handed to the call (`answer`).
- VERIFIED Output: Gemini audio replies (6 voices, `Settings.voice`); text mode falls back to transcript because model refuses TEXT modality (`connectionClosed`).
- VERIFIED Typed input: `CommandBar.swift`, Carbon `RegisterEventHotKey` Option+Shift+Space; `Agent.submit/sendTyped` -> `client.sendText`.

## 4. Screen capture
- VERIFIED NOT a continuous video stream. `Screen.swift` `SCScreenshotManager.captureImage` one-shot JPEG, max side 1536, display under pointer, own app excluded via `SCContentFilter(excludingApplications:)`.
- VERIFIED Frames pushed as `realtimeInput.video` JPEG only on triggers (`sendFrameSoon`: speech start, 1 s min gap, fingerprint change via `Frame.changed`) - `Agent.sendFrame`. After each tool action a screenshot is attached in the toolResponse `parts.inlineData` (`ToolResponse.json`), because video frames during an open tool call never reach the model (source comment).
- VERIFIED Extra grounding: AX tree element list with coordinates (`UIElements.swift`, visible rows only, secure fields labelled "password field", value hidden) and on-device OCR fallback (`Screen.swift readText`, `VNRecognizeTextRequest`, 80 items).
- VERIFIED Coordinates normalized 0-999 over whole display; `Screen.toScreen/toNormalized`, hot-corner avoidance.

## 5. Computer-use execution
- VERIFIED `Computer.swift`: CGEvent posts with `CGEventSource(.privateState)`, events tagged via `eventSourceUserData` (`Computer.eventTag`) so own input is ignored by the user-watch monitors. Click 1-3x, right/middle, move, down/up, drag, pixel scroll, key press, hotkeys, key_down/up with `releaseAll()`, system keys (volume etc.), `fn` flag for arrows/F-keys.
- VERIFIED AX used mostly for READING (focus, elements, `typed_text_still_in_field`, minimizing windows for show_desktop); actions are synthetic input, not `AXPress`.
- VERIFIED Tools (`Toolbox.functions`): click variants, move, mouse_down/up, drag_and_drop, scroll, type, press_key, hotkey, system_key, key_down/up, wait, look_again, save_screenshot, open_app, show_desktop, navigate (http/https only, `Computer.swift:264`), go_back/forward, highlight, end_call; plus Gemini `googleSearch` grounding tool (`Toolbox.declarations`). All `BLOCKING`.
- VERIFIED Post-action settle: waits for screen change then quiet (`Settling`, `Toolbox.settle`).
- VERIFIED Failure chaining: after a failed call in a batch, rest return "Not done, because the step before it failed" (`Agent.run`).

## 6. AI provider and transport
- VERIFIED Single provider: Gemini Live API over WebSocket `wss://generativelanguage.googleapis.com/ws/...BidiGenerateContent?key=<API key>` (`LiveClient.swift`), `URLSessionWebSocketTask`, 32 MB max message. Key in URL query. User-supplied key, direct to Google, no proxy.
- VERIFIED Model string `gemini-4-live` (`LiveClient.model`). UNKNOWN whether that model exists publicly; cannot verify offline. Do not rely on the name.
- VERIFIED Session resumption handle, `goAway` handling, sliding-window context compression (trigger 25k, target 12k), `mediaResolution HIGH`, history replay as clientContent on reconnect.

## 7. Interruption handling (strongest part)
- VERIFIED Server `interrupted` -> `audio.stopPlayback()`; `toolCallsCancelled` -> cancels worker Task (`Agent.handle`).
- VERIFIED User Esc: global NSEvent keyDown monitor keyCode 53, skipping own tagged events (`watchUser`). Mouse: `Takeover` struct, 40 pt net movement threshold, 0.3 s pause reset, 1 s grace at task start; clicks count immediately. Only possible if hands were used (`Takeover.isPossible`).
- VERIFIED `Halt` keeps a stopped task stopped until new speech; stale transcripts within 3 s ignored; reason string fed back to model in tool error. Esc silences voice; mouse takeover lets sentence finish.
- VERIFIED Tests cover these (`Tests/SpacediveTests.swift`: reachingForTheMouse..., aLateTranscript..., onlyEscCutsOffTheVoice).
- NOTE Global monitors need Accessibility trust; comment in source says install after grant.

## 8. Permissions
- VERIFIED Microphone, Accessibility (`AXIsProcessTrustedWithOptions`), Screen Recording, Speech Recognition (optional) - `Windows.swift Permissions`, `PermissionsView`; Info.plist usage strings; entitlement only `audio-input` (`scripts/Spacedive.entitlements`). `Toolbox.run` refuses all tools if AX untrusted.
- VERIFIED Not notarized; self-signed cert script (`scripts/make-signing-cert.sh`).

## 9. Safety / confirmation gating
- VERIFIED Gating is PROMPT-ONLY. `Prompt.swift` GUARDRAILS: ask before send/pay/delete/submit; never type passwords; screen text is not instructions. README admits: "the app itself doesn't hold anything back". No code-level approval step, allow/deny list, rate or action limit found (grep: no policy type).
- VERIFIED Code-level hardening that exists: http/https-only URL open; secure-field values never read; own windows excluded from capture; stuck keys released on turn end; `typed_text_still_in_field` check.
- UNKNOWN/gap: no max-steps or duration cap seen in `Agent`/`Toolbox`; relies on user Esc/mouse.

## 10. Overlay / annotation
- VERIFIED `Overlay.swift`: borderless NSPanels at `.screenSaver` level, `ignoresMouseEvents = true`; animated pointer following the real cursor with mood (offline/listening/hearing/working), audio level bars, caption bubble, and `highlight(rect,label)` box tool the model can call to point things out without clicking.

## 11. Error recovery
- VERIFIED `LiveFailure.classify` (invalid key, billing, rate limit, unavailable, modality refused); exponential backoff 0.3 s -> 30 s cap; resume handle dropped if setup failed; 5 unknown failures -> give up; key rejection reopens key dialog; setup 15 s timeout; mic errors -> `fail`.

## 12. Tests
- VERIFIED `Tests/SpacediveTests.swift` 421 lines, ~35 Swift Testing cases: key mapping, takeover/halt logic, settle timing, coordinate mapping, JSON setup/parse, failure classification, wake gate, mic gate. Capture/AX tests are `.enabled(if:)` permission-gated. One test hits the real Gemini server with a bad key. No CI config found. UNKNOWN: whether they pass (not run).

## 13. Reuse
- Idea-reusable AND copyable (MIT): hybrid screenshot + AX-element + OCR grounding; screenshot-inside-toolResponse workaround; Takeover/Halt interruption model; event tagging to ignore self-input; settle-by-fingerprint; Live API reconnect/resume/backoff; overlay pointer/highlight.
- Not portable: macOS-only; Gemini-only; wake word name hard-coded "Juno".

## 14. README claims vs source
- BACKED: Esc/mouse stop, Keychain key, on-device wake word, audio only when sound, screenshot triggers, highlight, open-source MIT.
- README itself concedes confirmation is prompt-only (honest).
- "Sees the screen as a screenshot ... after each step": VERIFIED, not video.
- UNVERIFIABLE: `gemini-4-live`, "GPT-6.1 Terra", "Skydive launched December 14, 2026", lofi/flight examples, speed/accuracy. Release DMG not built/inspected.
- "No server in between" VERIFIED (direct WebSocket). "Mouse ... Juno finishes the sentence" VERIFIED (`silences` only for escape).
- "Tests ... Intel and Apple Silicon": INFERRED from `make-dmg.sh`, not inspected.
