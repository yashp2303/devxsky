# Product feature inventory (Skydive → VisionSky)

Status: ✅ implemented & tested · 🟡 partial · ⛔ unsupported (reason) · Evidence IDs refer to `verified-inferred-unknown.md`.

| ID | Skydive feature (evidence) | VisionSky | Where | Confidence of match |
|---|---|---|---|---|
| F-01 | Entry: sidebar icon, Dock icon, shortcut (V) | ✅ Dock icon+menu, panel, ⌘⇧Space | `apps/desktop/src/main.ts` | High (shortcut chosen by us; Skydive's is U) |
| F-04 | Voice ↔ text in one session (V) | 🟡 both work; voice **live-untested** (Speech permission not granted) | `audio-engine`, `panel.ts` | Medium |
| F-05 | Voice as audio tokens, no STT hop (V) | 🟡 Claude Code has no audio input → continuous on-device STT (partials every word) → text | `devx-voice.swift` | **Differs (mechanism)** |
| F-06 | Starts acting before user finishes (V) | ✅ `UtteranceRouter`: stable partials dispatched early (instant commands after 150 ms, model tasks after 450 ms); extra words become steering updates. Live: Claude started 2.4 s before the user finished | `audio-engine`, `main.ts` | High (behaviour) |
| F-09 | Voice interruption (U) | ✅ barge-in: partial speech stops TTS; speech mid-task = steering message | `main.ts` | n/a |
| F-10 | Continuous live video (V) | 🟡 **continuous local capture** (ScreenCaptureKit stream, 10 fps, own windows excluded); the *model* still receives frames per action/task (Claude Code has no video input) | `devx-native.swift` FrameStream | **Differs at the model boundary** |
| F-13 | click/type/scroll/navigate (V) | ✅ + click-by-label (AX), drag, double/right-click, open_app, open_url, batches (`do_actions`); native click p50 ≈ 53 ms, 9/9 accuracy | `devx-native.swift`, `executor.ts` | High |
| F-14 | Overlays circle/highlight/text; restyle by asking (V) | ✅ circle, box, arrow, text, caption, colours via settings or the model | `overlay.ts` | Medium (visual style independent) |
| F-15 | Stop button / double-Esc / shortcut (V) | ✅ all three, tested | `devx-native.swift`, `main.ts` | High |
| F-16/17 | Mouse (V) / keyboard (I) takeover; user outranks agent | ✅ both, native-level, tested | `devx-native.swift` | High |
| F-18 | Few-second pause before send/delete (V) | 🟡 explicit approval, **timeout = deny** (Skydive's exact semantics U) | `safety` | Medium |
| F-19 | Other gated actions (U) | ✅ purchase, account, destructive shell, Cmd+Q, blocked apps | `safety` | n/a |
| F-20 | Token-level probes (I) | ⛔ not reproducible; deterministic classifier + system-prompt rules instead | `safety` | **Differs** |
| F-23 | Screen Recording + Accessibility (V) | ✅ same two permissions | `devx-native.swift` | High |
| F-24 | Mouse speed setting (V, future) | ✅ instant / fast / smooth | Settings, `set_speed` | n/a |
| — | Pause/resume, mid-task instruction update | ✅ | `orchestrator.ts` | n/a |
| — | Windows/Linux | ⛔ macOS only (native layer is Swift) | — | — |
| — | Instant voice commands without a model (DiveSky-style router) | ✅ apps, websites (Gmail, YouTube, any .com), searches, tabs, keys, scroll, click-by-label; ~160 ms last word → action | `fastpath.ts` | VisionSky addition |
| — | Pill UI “Control computer” + waveform + white stop, cursor-following pause button | ✅ modelled on the user-supplied reference screenshot | `pill.html`, `pause.html` | High (visual, from reference) |
| — | First-run permission onboarding | ✅ Screen Recording, Accessibility, Microphone, Speech, Claude Code check | `onboarding.html` | n/a |
