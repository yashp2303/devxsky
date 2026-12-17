# VisionSky — Progress

Last updated 2026-12-16.

## Done

- **Reverse engineering** of the target product's public behaviour (docs/reverse-engineering/*, 14 files + 6 repo reports), marked VERIFIED / INFERRED / UNKNOWN.
- **Architecture:**
  - Electron shell (pill, pause button, click-through overlay, onboarding, settings);
  - Swift daemons `devx-native` (input, AX, ScreenCaptureKit, takeover/Esc watcher, app activation) and `devx-voice` (on-device speech);
  - Claude Code headless as the model, with VisionSky tools over a loopback MCP server;
  - one ActionExecutor choke point (validate → approve → execute → observe → audit).
- **Speed:**
  - instant fast path for simple commands (≈150–480 ms from last word);
  - act-while-speaking router;
  - screen attached to every new task;
  - batched `do_actions`;
  - effort tied to the speed setting.
- **Voice (2026-12-16, parallel workers):**
  - W1: helper Info.plist, permission flow, device-change and 1-minute-limit recovery, real-ASR test;
  - W2: ASR-variant tolerant command parsing (+180 cases), fenced "stop";
  - W3: live transcript in the pill, actionable mic/speech errors, auto-restart with backoff, dedupe.
- **Cursor and icon:** animated white arrowhead agent cursor with click bounce and ripple (smoke-verified hotspot); blue cloud + pointer app icon wired into packaging.
- **Fixes this round:**
  - front-app detection ignores window-less agents (Siri);
  - `open_url` navigates the current browser tab via a verified AX value write;
  - `click_element` can target an app;
  - "close window" = ⌘⇧W;
  - unique screenshot temp files (race that dropped the attached screen).

## Open

1. **Grant Speech Recognition + Microphone** (human click): `open -W -n .build/DevXVoice.app --args request`. Then run `npx vitest run tests/integration/voice-real.test.ts`.
2. **Unlock the Mac** and re-run the desktop smoke test plus the live E2E (browser session, click by label, mouse takeover).
3. **Live microphone test** through the packaged app (`bash scripts/package-mac.sh`), speaking: open browser · open gmail · new tab · open youtube · search youtube for lofi music · scroll down · go back · close tab · stop.
4. Regenerate `docs/testing/benchmarks.md` (`npx tsx tests/performance/bench.ts`).
5. First git commit on a local branch (nothing committed yet; never push without explicit approval).

## Risks

- SkyLight activation and the Spotlight fallback rely on undocumented or UI behaviour.
- Claude Code has no audio/video input: speech is transcribed locally and the model sees screenshots.
- Each model step is ≈2–4 s; the fast path covers the common commands.
