# GitHub repository comparison

All six primary repos exist, are active (pushed 2026-12-15/16), and were shallow-cloned and **read, not run**. Per-repo evidence with file paths: `repos/*.md`. Commits inspected: Abhishek764 `0c42b68`, open-skydive `660e026`, icodehq `f7d4fce`, opendive `18806c6`, spacedive `0190333`, DiveSky `0c5fc96`.

| Repository | Language | Framework | Audio | Video | Computer control | Overlay | AI providers | Licence |
|---|---|---|---|---|---|---|---|---|
| Abhishek764/opensky | Python+TS | Electron + Python engine (JSON lines) | always-on mic, energy VAD, local/cloud STT | screenshots only | pyautogui; Windows UIA; no macOS AX | click-through canvas, capture-hidden | OpenAI-compat (10 presets) + CLI bridges | MIT |
| Steelman-Labs/open-skydive | Python 3.13 | PySide6; **Dexter submodule empty** | webrtcvad + MLX STT, streams sentences while speaking | Dexter only (UNKNOWN) | Dexter-1 + pixel actions (low level UNKNOWN) | status panel only | OpenAI Responses API | Apache-2.0 (Dexter UNKNOWN) |
| icodehq/opensky | Go+TS | Electron + Go sidecar | push-to-talk, batch STT, no TTS | active-window screenshots | CGEvent/SendInput/X11, window-identity guard | per-display overlay + confirm pill | OpenAI-/Anthropic-compat, mock | Apache-2.0 |
| zicojiao/opendive | Swift | AppKit, ScreenCaptureKit | continuous 16 kHz to Gemini Live, barge-in | screenshots per batch + frame-diff settle | CGEvent via one-tool DSL | buddy cursor, captions, ink (capture-excluded) | Gemini Live | MIT |
| abuzar0013/spacedive | Swift | SwiftUI/AppKit | duplex Gemini Live, wake word | throttled screenshots + AX/OCR list | CGEvent; AX read | pointer/caption/highlight | Gemini Live | MIT |
| pvasylets/DiveSky | Swift 6.2 | SwiftUI, Speech, Vision | on-device SFSpeech, wake word | on-demand window shots | **AX-first**, per-pid CGEvent, HID guard | HUD only | Apple Intelligence, Ollama, OpenAI, Anthropic | MIT |

Supporting refs 7–13 (openai-cua-sample-app, Playwright, MCP servers, Electron, Tauri, Ollama, ADK): confirmed to exist and active; **not source-traced** (scope), licence field not re-verified this session. Used only for design reference: MCP (tool protocol — adopted), Electron (shell — adopted), Tauri (rejected, see architecture-selection).

## Feature → decision matrix
| Feature | Best reference (file) | Approach | Advantage | Limitation | Reuse decision |
|---|---|---|---|---|---|
| Takeover/estop | spacedive `Halt`; DiveSky `InputGuard`; opendive Esc×2 | cursor-deviation / HID timestamp / key poll | no extra permission | heuristic | **Idea reused**, own Swift implementation |
| Settle-diff after action | opendive (frame diff) | hash compare | cheap verification | hash is coarse | **Idea reused** (`executor.ts`) |
| Overlay hidden from capture | opendive, Abhishek764 (`setContentProtection`) | exclude own windows | no recursion | needs visual proof | **Idea reused** |
| Approval gate in code | icodehq policy engine (single-use approval IDs) | enforced in executor | model can't skip | rules incomplete | **Idea reused**; stricter (timeout=deny) |
| AX-first targeting | DiveSky | AX actions before pixels | robust | not all apps | **Partially** (AX for grounding+safety; pixels for action) |
| Tool surface | opendive one-tool DSL | fewer tokens | compact | bespoke parser | rejected; MCP typed tools instead |
| Reconnect/backoff | spacedive | exp. backoff+resume | resilient | Gemini-specific | idea; Claude uses `--resume` |
| Sentence streaming while speaking | open-skydive (2-decode agreement) | commit stable words | early start | complexity | **Not implemented** (roadmap) |

**Licence/attribution:** no source file from any repo was copied; only architectural ideas, so no notices are carried. If code is copied later (e.g. OpenDive's `KeyMap`, MIT-from-open-computer-use) the MIT notices must be preserved. Apache-2.0 repos (icodehq, open-skydive) would additionally require NOTICE handling.
**Claims not backed by source found:** Abhishek764 says "nothing stored" but logs transcripts; macOS/Linux support is README-only for its desktop app; icodehq's global PTT/double-Esc are Windows-only; open-skydive's Dexter is absent from the clone; "gemini-4-live"/latency figures in OpenDive/Spacedive are unverifiable offline.
