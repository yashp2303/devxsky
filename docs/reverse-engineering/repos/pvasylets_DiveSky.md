# pvasylets_DiveSky (DiveSky)

Source read-only at `visionsky-research/repos/pvasylets_DiveSky`. Tags: VERIFIED = source seen, INFERRED, UNKNOWN.
Paths relative to `Sources/`. ~4,000 lines of Swift (App ~2,900, Core ~900). Its own `docs/architecture.md` names OpenDive as the reference and says it is a different design.

## 1. Language, framework, dependencies, licence
- VERIFIED Swift tools 6.2, macOS 26+ only (`Package.swift`). Targets: `DiveSkyCore` (pure logic), `DiveSky` (SwiftUI app), `DiveSkyBench`, `DiveSkyTests`. No third-party packages.
- VERIFIED Apple frameworks: SwiftUI, AppKit, Speech, AVFoundation, ApplicationServices (AX), ScreenCaptureKit, Vision, FoundationModels, Carbon.
- VERIFIED Licence MIT, "DiveSky contributors" (`LICENSE`). No third-party notices file.

## 2. Entry point and init trace
- VERIFIED `DiveSky/DiveSkyApp.swift`: `@main DiveSkyApp` (SwiftUI) with `ConsoleModel`, `GlobalHotKey`, `SessionHUD`; scenes: console `Window`, `MenuBarExtra`. Hot keys via Carbon: ⇧⌘. (id 1) and ⌥⌘. (voice, id 2).
- VERIFIED Input path: typed text `ConsoleModel.run` or voice `toggleSpeech` -> `submit` -> `IntentRouter` (Core) -> either `executeDirect` (`DirectWorkflow` -> `Desktop`) or `executePlan` (`PlanRunner`). One running task plus a single replacement slot (`enqueue`).

## 3. Voice / audio flow
- VERIFIED STT is local: `SpeechInput.swift` uses `SFSpeechRecognizer` with `requiresOnDeviceRecognition = true`, partial results, AVAudioEngine tap, contextual strings for English and Russian. Fails with a message if on-device support is missing.
- VERIFIED Turn detection in Core: `VoiceTurn` (430 ms silence + 170 ms stable transcript; direction words 95 ms/320 ms fast path), with RMS sound threshold computed in the tap. 45 ms timer drives `advanceVoice`.
- VERIFIED Wake word: "Computer"/"Компьютер"/"komputer" prefix required by default (`requireAddress`), stop phrases always accepted (`VoiceTurn.isStop`, EN/RU/PL). README states addressing is a filter, not speaker authentication (`VoiceTurn.command` comment).
- VERIFIED No TTS or audio output in the app (grep: no AVSpeechSynthesizer). Audio never leaves the Mac; remote planners receive text only.

## 4. Screen capture flow
- VERIFIED Per-window screenshots on demand, not video. `WindowReader.capture` uses `SCShareableContent` and requires exactly one matching on-screen layer-0 window of the target pid.
- VERIFIED Uses: Vision OCR (`RecognizeTextRequest`) for "read window" and "click text"; JPEG q0.72 base64 for optional vision planners (Ollama if `allowVision`, remote only with `shareRemoteImage`); a 32x32 fingerprint before a coordinate click (`Frame.fingerprint`, delta <= 160 else `stale`); optional 800 ms change-latency diagnostic (`changeDelay`).
- VERIFIED Captures kept in memory only (README; no write calls seen in `WindowReader`).

## 5. Computer-use execution
- VERIFIED Primary path is the Accessibility tree: `Desktop` actor (`Desktop.swift`) builds `AXUIElement` snapshots (BFS of the window, roles, titles, enabled, supported action) and performs `AXUIElementPerformAction` (press/pick/showMenu), focus, `kAXSelectedTextAttribute` insertion when settable.
- VERIFIED Fallback input is `CGEvent` posted per process with `postToPid(target.id)` (keys, Unicode text, wheel events in `BrowserScroll.swift`, clicks/gestures in `WindowReader`), not the global HID tap. Coordinates are a 1-999 grid in a window frame (`Gesture`, `Frame.point`).
- VERIFIED Verifications before dispatch: pid, frontmost app, focused window identity/title/document (`Desktop.pin`/`validateWindow`), top window at click point, control resolve with ambiguity stop (`ControlMatcher`, `ControlQuery`).
- VERIFIED Action vocabulary is small: open app, visit URL, press control, press text (OCR), type, key, scroll, navigate, gesture (drag, control-drag rotate, zoom). A direct-command chain is capped at 12 steps; planner at 8 (`PlanProgress.maximum`).
- VERIFIED App launch through `AppLauncher.swift` (Launch Services, bundle IDs, standard folders).

## 6. AI providers and transport
- VERIFIED Three optional planners behind `PlannerBackend`: Apple Intelligence (`LocalPlanner.swift`, `@Generable`, `LanguageModelSession`, default), Ollama at `http://127.0.0.1:11434/api/chat` (`OllamaPlanner.swift`, rejects names containing "cloud", no proxy), remote `RemotePlanner.swift` -> `https://api.openai.com/v1/responses` or `https://api.anthropic.com/v1/messages`.
- VERIFIED Request/response only (stateless HTTP, JSON-schema constrained `{operation, argument}`), `store: false` for OpenAI, no redirects (`NoRedirect`), ephemeral session, key session-only or env var. Default model strings `gpt-4.1-mini`, `claude-sonnet-4-6` (existence UNKNOWN).
- VERIFIED Direct commands do not call any model: `IntentRouter` + `PhraseBook`/`Commands` rules in Core (EN/RU, ordinals, sequences with "then").

## 7. Interruption handling
- VERIFIED `InputGuard`: records the last HID event timestamp at the start; `check()` before each dispatch throws `DesktopError.intervened` if physical keyboard/mouse input arrived (5 ms tolerance). Also `Task.checkCancellation` at every step.
- VERIFIED Stop: spoken "stop", ⇧⌘. hotkey, menu bar Stop, Esc menu shortcut (app-scoped; INFERRED works only while DiveSky is frontmost). `stop()` ends voice, clears queue, cancels run, rejects pending review.
- VERIFIED `ReviewGate`: one pending review, late cancel cannot consume a replacement's answer.
- No model barge-in because there is no model audio.

## 8. Permissions
- VERIFIED Accessibility (`AXIsProcessTrusted` in `Desktop.checkPermission`), Screen Recording (`CGPreflightScreenCaptureAccess`), Microphone and Speech Recognition (`SpeechInput.start`; Info.plist usage strings in `script/Info.plist`). Each fails with an explanatory `DesktopError`.

## 9. Safety / confirmation gating
- VERIFIED Planned (model) actions: `ActionReview.needsApproval(planned: true)` is true for every action except open/visit/inspect/read; UI "Allow once" via `ReviewGate`. Read-only goals (`CommandParser.readOnly`) reject all actions; repeated action rejected; max 8 steps.
- VERIFIED Remote disclosure: before every remote request the exact goal, app, up to 72 control labels and image are shown for approval (`PlanRunner` `disclose`); changing provider resets image consent; drafts omit labels and image.
- VERIFIED Direct commands (not planned) run without review, except partial control-name match or an ordinal choice, which review (`ConsoleModel.execute`). The user states this risk in README ("Direct commands execute immediately").
- VERIFIED Draft review flags numbers absent from the request (`DraftReview.newNumbers`). Admitted in README to miss invented names.
- VERIFIED Ambiguous control names stop; search focus verified via AX roles without reading field values.

## 10. Overlay / annotation
- VERIFIED `SessionHUD.swift`: floating `NSPanel` at screen bottom with waveform, transcript and status, shown during voice/busy. Review panel lives in `ConsoleWindow.swift`.
- VERIFIED No cursor overlay, no on-screen annotation or drawing, no visible pointer motion (events are posted per process).

## 11. Error recovery
- VERIFIED Typed `DesktopError` cases (`stale`, `intervened`, `foreground`, `focus`, `missing`) end the step with a message; no retry loop; failed unverified search stops the chain. `Pin` revalidation after each step. Plan ends after text insertion. Voice: speech errors end the session; the recognizer restarts after each turn (`listen`).
- VERIFIED No reconnection logic needed (HTTP per step); 60 s URLSession timeout.

## 12. Tests
- VERIFIED About 47 test functions in 9 files (Commands 13, Intent 7, Planner 7, Sequence 7, Remote 4, Review 3, others) for Core routing, parsing, review, planner request building. `divesky-bench` measures routing latency. CI `.github/workflows/macos.yml` runs `swift test`, bench, app staging and `codesign --verify` on macos-26. No test drives the real AX/CGEvent layer; live results are manual (`docs/verification.md`).

## 13. Reusable as idea vs copyable
- Ideas: AX-first execution with identity pinning; HID-timestamp intervention guard; single-slot review gate; per-step disclosure before remote calls; deterministic phrase router before any LLM; wake-word as input filter; local-first planner with strict JSON schema; pixel fingerprint before coordinate click.
- Copyable: MIT, keep notice. Core module (`IntentRouter`, `Commands`, `VoiceTurn`, `ReviewGate` logic) is the most portable; app layer needs macOS 26 and Apple Intelligence APIs. Languages EN/RU/PL hard-coded in `PhraseBook`.

## 14. README claims not backed or only partly backed
- "Voice control... inspired by Skydive": it is not a continuous multimodal session (own docs admit). No live audio/video to a model; general tasks go through slow per-step planning.
- "Speech recognition... ran locally": VERIFIED, but accuracy/latency numbers in `docs/verification.md` (e.g. 20 of 20, p50 96 ms) are self-reported manual runs; UNKNOWN reproducibility.
- "Plans stop after eight actions", "requires review": VERIFIED. "Approval for direct commands": not provided by design.
- Esc as stop is only an in-app menu shortcut (not global), unlike README's hotkey wording; INFERRED from `DiveSkyApp.swift`.
- Release videos (v0.1.0/v0.1.1) are not in the repo; UNKNOWN.
