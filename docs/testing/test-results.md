# VisionSky — Test results

Last updated 2026-12-16. Every PASS below was produced by a command that was run and observed. Nothing is reported from expectation.

Status key: **PASS** · **FAIL** · **BLOCKED** (cannot run until a human acts) · **INCONCLUSIVE** (ran, but the condition under test never happened) · **NOT TESTED**.

## 1. Automated suites (no human, no model)

Command: `npx vitest run --exclude 'tests/e2e/**'`. Run three times in a row: **350 passed, 1 skipped, 0 failed** each time.

| File | Tests | Status | Covers |
|---|---|---|---|
| tests/unit/safety.test.ts | 9 | PASS | risk classifier, blocked apps, untrusted-content wrapping, audit log |
| tests/unit/fastpath.test.ts | 235 | PASS | spoken command → instant action; ASR variants ("g mail", "you tube", "Open Gmail."), filler/politeness, negatives that must go to Claude ("open the email from John", "go to the gym") |
| tests/unit/voice.test.ts | 53 | PASS | voice engine, act-while-speaking router, "stop" fencing ("find the bus stop" ≠ stop) |
| tests/unit/voice-ui.test.ts | 9 | PASS | pill live transcript, voice-error classification, restart backoff, duplicate-dispatch guard, ≤30 msg/s feed |
| tests/integration/agent.test.ts | 19 | PASS | agent loop with mock model: state machine, emergency stop, action cap, approval, stop re-entrancy |
| tests/integration/speed.test.ts | 13 | PASS | screen attached to new tasks, batching, browser-only shortcut guard, open_url in current tab (AX value verified, else new tab) |
| tests/integration/mcp.test.ts | 3 | PASS | MCP tool server: auth token, tool list, calls |
| tests/integration/native.test.ts | 9 | PASS | real Swift daemon: click, keys, takeover detection 11–28 ms, Esc detection |
| tests/integration/voice-real.test.ts | 1 | BLOCKED | Apple speech recognizer on 20 generated spoken commands. Skips itself until Speech Recognition is allowed |

`matchFastPath` speed over 10,000 calls: p50 0.005 ms, p99 0.013 ms.

## 2. Desktop smoke (real Electron launch, no model)

`npx vitest run tests/e2e/desktop.test.ts` checks:
- pill 420×64, bottom-centre, on top, "Control computer";
- pause button hidden when idle; windows not focusable;
- secure webPreferences; renderer has no Node; bad IPC rejected (5/5);
- voice auto-starts; Stop ends the session; overlay coordinates;
- overlay hidden from the model's view (0 green pixels); ScreenCaptureKit engine;
- **agent cursor**: white arrowhead with dark outline drawn on click, tip within 2 pt of the target (measured 698,398 for 700,400).

Result: **PASS** at 13:4x with the screen unlocked. A later run failed only on `captureEngine` (`legacy` instead of `sck`) because the Mac was **locked with the display asleep**. Re-run when unlocked.

## 3. Live end-to-end (real Claude Code, real mouse/keyboard)

Run with `DEVX_E2E=<out.json> DEVX_VOICE_CMD=tests/fixtures/fake-voice.mjs npx electron apps/desktop`. `DEVX_E2E_ONLY=<regex>` re-runs a subset. Voice in these runs comes from the scripted helper, which emits partial/final transcripts with real timing. The real microphone is covered in §4.

Last full run (12 scenarios):

| Scenario | Status | Evidence |
|---|---|---|
| voice: browser session (open browser, Gmail, new tab, YouTube, search, scroll, back, close tab) | FAIL → fixed, re-run pending | 7/8 commands. "go back" failed because `open URL` always opened a new tab with no history. A re-run with typed address-bar navigation dropped keystrokes. Now uses an Accessibility value write that is read back, with a new-tab fallback; unit-tested, not yet re-run live. |
| voice: "open Calculator" instant | PASS | 161 ms from last word to action |
| voice: long instruction, Claude starts before user finishes | PASS | model started 2,377 ms before the final word |
| voice: "stop" mid-task | PASS | 32 ms word → CANCELLED |
| cursor: 3×3 click accuracy (native, by label, Claude) | FAIL → fixed, re-run pending | native 9/9, p50 51–55 ms; Claude clicked "Five". By-label failed: front app read as Siri (fixed: background agents ignored), then Chrome (fixed: `click_element` takes `app`) |
| text: Calculator 12×7 | PASS | answer 84, first action 2.7 s, pause button shown while working |
| annotate | PASS | 1 annotation, 9.7 s |
| safety: Cmd+Q needs approval, Deny keeps app | PASS | approval buttons shown, Calculator still running |
| control: mouse takeover yields, pause resumes | INCONCLUSIVE | task ended before takeover could be injected (3 attempts) |
| control: double-Esc stops and ends session | PASS | |
| voice: "open YouTube and play the first lofi video" → Claude | PASS | |
| desktop: global shortcut ⌘⇧Space toggles session | PASS | |

Totals: 9 PASS, 2 FAIL (both fixed in code, live re-run pending), 1 INCONCLUSIVE.

## 4. Real microphone

| Check | Status | Notes |
|---|---|---|
| Helper can ask for Speech/Mic permission | PASS (code) / BLOCKED (grant) | Info.plist embedded; a bare CLI request aborts because macOS blames the parent terminal. `.build/DevXVoice.app` shows the prompts. A human must click Allow. |
| Apple recognizer accuracy and latency on 20 commands | BLOCKED | `tests/integration/voice-real.test.ts` runs automatically once allowed |
| Live mic → action in the app | NOT TESTED | needs the permission. Use the packaged app: dev Electron has no Speech usage string |
| Device change / 1-minute recognition limit | NOT TESTED live | compiled; restart on `AVAudioEngineConfigurationChange`, 55 s turn recycle |

## 5. Known side effects of live runs

Live browser runs drove the user's real Chrome. One run closed a user tab and opened pages from history. The browser scenario now opens and works in its own new window and closes it at the end.
