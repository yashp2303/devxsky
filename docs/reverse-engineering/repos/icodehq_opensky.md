# icodehq_opensky (iCode Dive) - source analysis

Basis: shallow clone, read-only. Paths relative to repo root. Tags: VERIFIED = source seen; INFERRED; UNKNOWN. Product name in source is "iCode Dive"; repo dir is `opensky`.

## 1. Stack, deps, licence
- VERIFIED Two processes. Go 1.26 sidecar (`sidecar/go.mod`; only dep `BurntSushi/xgb` for X11; macOS via cgo) + Electron 45 / React 19 / TypeScript / Vite UI shell (`desktop/package.json`). ~22k Go lines, ~8.7k TS in main/shared.
- VERIFIED Licence Apache-2.0 (`LICENSE`, `THIRD_PARTY_NOTICES.md`: bundles whisper.cpp MIT, OpenBLAS, SDL2). Copyable with notice/NOTICE obligations and patent grant.

## 2. Entry point and init trace
- VERIFIED `sidecar/cmd/sidecar/main.go` `main -> run`: flags/env (`ICODE_DIVE_*`) -> `policy.ParseMode` -> `resolveBridge` (auto/mock/windows/linux/macos) -> `resolveModelConfig` (mock/openai-compatible/anthropic-compatible) -> `resolveSTTConfig` -> `service.New` -> `buildServer` registers JSON-RPC handlers (`task.submit`, `stop`, `voice.start/pcm/stop/cancel`, `confirm.response`, `preview.start/cancel`, `model.check`, `runs.*`, `window.*`) over NDJSON stdio.
- VERIFIED `desktop/src/main/main.ts` (2291 lines) spawns sidecar (`sidecar.ts`), creates Dive Bar, Console, Overlay, Confirm Pill, tray, onboarding; registers global shortcut Ctrl+Alt+Space (show bar) only (`main.ts:2102`).

## 3. Voice / audio flow
- VERIFIED Push-to-talk, not always-on. Renderer `voice/voiceController.ts`: `getUserMedia` (echoCancellation/noiseSuppression/AGC all false) -> `AudioWorkletNode` `public/worklets/pcm-worklet.js` 20 ms PCM16 16 kHz frames -> IPC -> sidecar `voice.pcm`.
- VERIFIED Sidecar: `internal/voice/vad.go` energy VAD trim, WAV encode, then batch STT: `whisper.go` managed `whisper-server` child (local-whisper), `openai.go` OpenAI-compatible endpoint, or mock. Transcript then auto-submits as task text. No TTS / spoken replies found (grep: none) - output is text UI only. No streaming/duplex voice.
- VERIFIED Global PTT hook (Ctrl+Shift+Space) and double-Esc stop are WINDOWS ONLY: `internal/voice/ptt_windows.go` low-level hook; `ptt_other.go` returns `ErrUnsupportedPlatform`; `shared/platform.ts pttShortcutLabel` returns '' off win32; `SettingsView.tsx:109` labels it "Windows global hook". On macOS only the in-window mic button path exists (INFERRED from absence of other hook).

## 4. Screen capture
- VERIFIED Screenshots, not video, and only the ACTIVE WINDOW. macOS: `desktop/macos/bridge_darwin.go` `Capture` shells `/usr/sbin/screencapture -x -o -l<windowID> -t png` (line ~399). Frames per `observe` tool call and returned after every action; context budget keeps latest frame + thumbnails (`agent/context_budget.go`).
- VERIFIED Tools `observe`, `observe_region` (zoom), `wait_for_change` (`desktop.WaitForChange`, diff in `desktop/diff.go`). Coordinates normalised 0-1000 relative to latest frame (`agent/prompt.go`).
- VERIFIED Own UI hidden from capture via Electron `setContentProtection(true)` (`main/overlay.ts`, `confirmPill.ts`, `main.ts`). INFERRED: on macOS this only matters for full-screen capture; window capture already excludes other windows.
- NO accessibility tree: macOS bridge uses AX only for `AXIsProcessTrusted` check (`bridge_darwin.go:112-116`); targeting is pure vision.

## 5. Computer-use execution
- VERIFIED macOS: CGEvent mouse/keyboard/scroll/drag/unicode text via cgo (`bridge_darwin.go` C section: `CGEventPost(kCGHIDEventTap)`), launch via `exec`. Also Windows (`desktop/windows/input.go`, SendInput) and Linux X11 (`desktop/linux/bridge_linux.go`, xgb). Wayland unsupported (docs/architecture).
- VERIFIED Tool set (`internal/tools/`): observe, observe_region, wait_for_change, plan, mark, click, type, press, scroll, drag, open_url, open_app, done, fail.
- VERIFIED Stale-target protection `tools/actions.go:50-66`: rejects action if active window ID, rect, or DPI differs from observed frame ("call observe again before acting").
- VERIFIED Min action interval 250 ms, max 50 actions, 5 min task cap (`config.Default`, `policy.WaitForSlot`, `service.go:232`).

## 6. AI provider and transport
- VERIFIED Generic: streaming OpenAI-compatible Chat Completions (`model/openai/client.go`, SSE, `/chat/completions`) and Anthropic-compatible Messages (`model/anthropic/client.go`), plus mock (`model/mock.go`). Base URL/model/key user-set; works with Ollama/vLLM etc. if vision-capable (INFERRED, not run). Truncated stream treated as error. `model.check` RPC.
- VERIFIED Turn-based tool-calling loop `agent/loop.go Run`: plan -> stream -> tool calls -> policy -> execute -> frame -> repeat. System prompt `agent/prompt.go`. No realtime/live API; no model-native computer-use tool (custom function tools only).
- API key: Electron `safeStorage`-style encrypted store (`main/secrets.ts`), passed to sidecar by env at launch (VERIFIED per README; `secrets.ts` exists, not deeply read).

## 7. Interruption handling
- VERIFIED Stop is a cancellation of task context: RPC `stop` -> `service.Stop`; loop checks `ctx.Err()` before each iteration/tool and in model stream callback (`loop.go finishContext`). Context timeout at `MaxDuration`.
- VERIFIED Approval wait cancels on stop; approval timeout 5 min default (`service/approval.go`). Voice: `voice.cancel`.
- Not found: barge-in on voice (no TTS), mouse-takeover detection. Esc x2 emergency stop = Windows hook only. Stop is otherwise a UI button/tray item (INFERRED).

## 8. Permissions
- VERIFIED macOS bridge checks Accessibility (`AXIsProcessTrustedWithOptions`) and Screen Recording (`CGPreflightScreenCaptureAccess` / `CGRequestScreenCaptureAccess`); onboarding has runtime/screen/mic checks. Mic via Chromium `getUserMedia`. No sandbox entitlements inspected (UNKNOWN: mac entitlements/signing in `electron-builder.cjs` not read).

## 9. Safety / confirmation gating (strongest part)
- VERIFIED CODE-enforced policy engine `policy/policy.go`: modes dry-run (deny all side-effects) / review (default; approval for every side-effect) / auto. Unknown tools treated as side-effect by default (`IsSideEffect`). Action cap, rate limit.
- VERIFIED Approval broker `service/approval.go` with single-use request IDs and timeout; UI Confirm Pill anchored at target with countdown, auto-deny on timeout (`main/confirmPill.ts`).
- VERIFIED Loop guards `agent/guard.go`: repeated identical call, repeated click at same point, no-visible-change threshold; recovery hint injected (`noChangeRecoveryHint`).
- WEAKNESS VERIFIED: `sensitiveReason` only flags Win key, Alt+F4, Ctrl+Shift+Esc - Windows-centric; no Cmd-based list, so on macOS auto mode `cmd+q`/`cmd+delete` is not escalated.
- No prompt-injection handling beyond system prompt; prompt is short and has no "screen text is not instructions" rule (read `prompt.go`).

## 10. Overlay / annotation
- VERIFIED Per-display transparent click-through overlay window (`main/overlay.ts`, `renderer/OverlayApp.tsx`) draws target rings, drag lines, model `mark` labels (`tools/mark.go`); excluded from capture. Dive Bar (`BarApp.tsx`), Console with step timeline and frame strip, history replay in renderer only.

## 11. Error recovery
- VERIFIED Model errors end run with `FinishError` (no retry loop seen in `loop.go`); guard-based recoverable signals; stale-window errors fed back to model; context compaction (`context_budget.go`); whisper health/startup timeout; sidecar restart on settings change. UNKNOWN: automatic sidecar crash restart in `main/sidecar.ts`.

## 12. Tests
- VERIFIED Substantial Go tests (loop, guard, policy, approval, voice, whisper, both model clients, store, rpc, tools; ~8k lines `_test.go`), `-race` CI on Linux/Windows/macOS (`.github/workflows/ci.yml`). `dive-eval` + 10 JSON tasks (`tests/tasks/`) run against a WIN32-only fixture app (`cmd/fixture-app/main_windows.go`). No renderer/TS unit tests found. UNKNOWN: results; docs/evaluation.md says real-model results not yet published.

## 13. Reuse
- Copyable (Apache-2.0, keep NOTICE): policy engine + approval broker pattern, run guards, context budget, stale-window check, JSON-RPC sidecar protocol (docs/protocol.md), whisper.cpp managed child, macOS cgo CGEvent bridge, Confirm Pill/overlay design.
- Idea only: Electron shell (heavy for a Mac-native target).

## 14. README claims NOT backed / qualified
- "Cross-platform", "voice included": macOS has no global PTT, no TTS; voice is batch STT.
- "Hold Ctrl+Shift+Space / Esc x2" is Windows-only in source.
- Packaging/eval maturity is Windows-first: fixture app and installer smoke are Windows; README "#1 alternative", "Skydive alternative" are marketing. macOS DMG built in CI per release.yml (INFERRED from README; workflow not read).
- "Does not stream the desktop": VERIFIED (active window screenshots).
- "Safe by default": policy default is review (VERIFIED) but see sec. 9 mac gap.
- Local-model claim INFERRED; vision capability is the user's problem.
