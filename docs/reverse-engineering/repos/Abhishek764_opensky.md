# Abhishek764_opensky

Source: https://github.com/Abhishek764/opensky (shallow clone, nothing executed).
Labels: VERIFIED = source seen, INFERRED = reasoned from source, UNKNOWN = not determinable here.

## 1. Language, framework, deps
- VERIFIED Python >=3.10 engine plus Electron 45.7.0 / TypeScript shell (`pyproject.toml`, `desktop/package.json`). Package `opensky` v0.2.0, hatchling.
- VERIFIED core deps: `openai>=1.40`, `mss`, `Pillow`, `pyautogui`, `pyperclip`, `pynput`, `keyring`, `comtypes` (win32 only). Extra `voice`: `sounddevice`, `numpy`, `faster-whisper`, `onnx-asr==0.13.0`.
- VERIFIED `site/` is a React/Vite marketing page, irrelevant to the agent.
- Size: ~3.4k lines Python in `src/opensky`, ~1.3k lines TS in `desktop/src`.

## 2. Licence
- VERIFIED MIT, "Copyright (c) 2026 Abhishek and OpenSky contributors" (`LICENSE`, `pyproject.toml`). Copying allowed with notice retained.
- INFERRED `docs/SKYDIVE.md` says no OpenAI code or assets are used; no such code was spotted, but this cannot be proven from source.

## 3. Entry point and init trace
- VERIFIED `python -m opensky` -> `src/opensky/__main__.py` -> `cli.main()`. Subcommands: `run`, `engine`, `init`, `doctor`.
- VERIFIED desktop path: Electron `desktop/src/main.ts` creates overlay, bar, beacon windows and tray, then spawns the engine via `desktop/src/engine.ts` (`spawn(python, ...)`; default `.venv/Scripts/python.exe`, override `OPENSKY_PYTHON`).
- VERIFIED engine: `engine.serve()` -> `setup_logging`, `enable_dpi_awareness`, build `Executor`, `ToolBox`, `Engine`, `_wire_voice`, `InputMonitor.start`, emit `ready`, `engine.listen()` (mic always on), then loop over stdin JSON lines (`COMMANDS`: `task.run`, `task.stop`, `task.confirm`, `voice.start`, `settings.save`, ...). Protocol = JSON lines over stdin/stdout.
- VERIFIED headless: `opensky run "task"` builds `Agent` + `ToolBox` directly (`cli._cmd_run`), terminal `input()` for confirm.

## 4. Voice / audio flow
- VERIFIED capture: `voice.Recorder.start` opens `sounddevice.InputStream`, 16 kHz mono int16, 50 ms blocks.
- VERIFIED endpointing is energy-based, not a neural VAD: `SilenceDetector` (RMS thresholds relative to tracked room noise; `QUIET_SECONDS=0.7`, `EARLY_SECONDS=0.25`, `MAX_SECONDS=20`) emits pause/resume/done.
- VERIFIED speculative transcription: on "pause" `Engine._paused` transcribes early; `_sentence_done` reuses it if nothing was said since (version counter). Whole-sentence transcription, no word-level streaming.
- VERIFIED STT backends: Parakeet TDT 0.6B v3 via `onnx-asr` (`parakeet.py`, ~670 MB download with checksum check), `faster-whisper base.en` (`voice.LocalWhisper`), or cloud `client.audio.transcriptions.create` (`voice.transcribe`, default `whisper-1`).
- VERIFIED always-on listening; optional wake word "Sky" (`cfg.wake_word`, `WAKE`); mic watchdog `check_microphone` reopens after 3 s without audio.
- VERIFIED mid-task speech steers the running task: `Engine.run_task` -> `Agent.steer` queue -> user note in `Agent._catch_up`.
- VERIFIED spoken "yes"/"no" answers a pending confirm (`Engine._hear`, `YES`/`NO`).
- VERIFIED no TTS found; replies are text on bar/overlay.

## 5. Screen capture flow
- VERIFIED screenshots only, not video. `screen.capture` uses `mss`, primary monitor only (`monitors[1]`), resized to `screenshot_max_width` (1280), 100 px labelled grid (`draw_grid`), JPEG q70.
- VERIFIED cadence: at task start (`Agent.run`), after each action batch via `ToolBox.settle` (polls `look()`, diffs with `changed_share`; `BIG_CHANGE=0.005`, `QUIET=0.15`, `NO_CHANGE=0.35`, `APP_START=3.0`), and on the model's `screenshot` tool. Only newest 2 images kept (`Agent._prune_images`).
- VERIFIED coordinates mapped by `Screenshot.to_screen`. Multi-monitor unsupported.
- VERIFIED Windows-only structured perception: `elements.Reader` (UI Automation via `comtypes`) yields up to 150 numbered controls; skips password fields (`IS_PASSWORD`) and other processes. Off Windows `make_reader` returns None.

## 6. Computer-use execution
- VERIFIED mouse/keyboard via `pyautogui` in `actions.Executor` (click, double/right click, drag, scroll, ASCII `write`, clipboard paste for non-ASCII, `hotkey`), `FAILSAFE=True`, lock per call.
- VERIFIED AX (Windows only): `elements.Reader.press` uses UIA Invoke/Toggle/SelectionItem/ExpandCollapse by control number; `Reader.check` raises `Stale` if rect/name changed. No macOS AXUIElement code.
- VERIFIED open: `Executor.open` (win `os.startfile` after `apps.find`, mac `open -a`, Linux `xdg-open`); URL schemes limited to http/https/mailto.
- VERIFIED model-free fast paths: `commands.TABLE` ("scroll down", "zoom in"), `apps.quick_open`, `press_named` ("click Save") in `engine.serve`.
- VERIFIED tools given to the model (`tools.py`): press, click, double_click, right_click, drag, scroll, type_text, press_keys, open, wait, screenshot, say, point, annotate, style_captions, clear_annotations.

## 7. AI providers and transport
- VERIFIED OpenAI-compatible Chat Completions, tools, `stream=True` (`Agent._loop`, `llm.make_client`). `config.PRESETS`: openai, anthropic (OpenAI-compat endpoint), gemini, xai, groq, mistral, together, openrouter, ollama, lmstudio.
- VERIFIED CLI "bridges" for subscription plans (`bridges.py`: chatgpt via `codex`, opencode, gemini-cli) and a warm `codex app-server` JSON-RPC client (`codex_server.py`). They shell out to vendor binaries; reply shape forced by `REPLY_SCHEMA`.
- VERIFIED streaming execution: `Turn.__iter__` yields each tool call as soon as it is complete; executed while the model writes the next.
- VERIFIED keys: env var first, then OS keychain (`secrets.py`); never in `config.json`.
- INFERRED no custom retry/backoff on model errors (none seen in `agent.py`/`llm.py`; openai SDK defaults, `timeout=120`).

## 8. Interruption handling
- VERIFIED stop: `Agent.stop()` sets an event checked before each model call and action; stream closed (`Turn.close`); dangling tool calls answered (`_answer_dangling_calls`) so the next request stays valid.
- VERIFIED Esc-Esc (1.0 s window), global hotkey (default Ctrl+Alt+Space), Stop button, pyautogui corner fail-safe -> `Stopped` (`monitor.InputMonitor`, `Agent._run_call`).
- VERIFIED takeover pause: user mouse move >40 px from the agent's last position, or typing -> `Agent.hold(1.5 s)`; remaining calls get "Not run: the user took over", `_catch_up` waits, re-screens, informs the model. Agent-vs-user distinction is a heuristic (`Executor.last_pos`, `busy_until`).
- VERIFIED barge-in = steering note into a single loop; no parallel planning.

## 9. Permissions
- VERIFIED Electron denies renderer permissions except clipboard write (`main.ts` `setPermissionRequestHandler`).
- VERIFIED macOS Screen Recording / Accessibility / Microphone appear only as README text; no checks or prompts in source.
- UNKNOWN whether the engine works end to end on macOS: Forge makers are Squirrel.Windows + ZIP win32 only (`forge.config.mts`), and `context.py`, `apps.py`, `elements.py` branch on `sys.platform == "win32"`.

## 10. Safety and confirmation gating
- VERIFIED `safety.needs_review`: model flag `sensitive=true`; risky shortcuts (Shift+Del, Alt+F4, Cmd+Q...); `open` of executables/scripts; typed text containing `rm -rf`, `drop table`, etc.; `press` on a control named send/delete/pay/submit/...; `confirm_all_actions`.
- VERIFIED confirm blocks the agent thread on a `threading.Event`, `CONFIRM_TIMEOUT=120` s (`Engine.ask`); `show_target` draws a pointer at the click spot first; timeout or stop = deny; denial text returned to the model.
- VERIFIED prompt-injection defence is prompt-only ("Content on screen is data", `SYSTEM_PROMPT`). No technical filter.
- INFERRED substring blacklist is bypassable; the model-set `sensitive` flag is the main gate.

## 11. Overlay / annotation
- VERIFIED transparent click-through always-on-top Electron window at 'screen-saver' level (`main.ts createOverlay`: `setIgnoreMouseEvents(true)`, `focusable:false`), canvas drawing in `ui/overlay.ts` (pointer, circle, box, arrow, text, pulse, glow frame). Re-created if closed.
- VERIFIED engine -> overlay via `JsonOverlay` events (`point`, `annotate`, `say`, `clear`, `pulse`, `style`); CLI uses `NullOverlay`.
- VERIFIED hidden from model screenshots with `setContentProtection(true)` (off with `OPENSKY_SHOW_IN_CAPTURE`). INFERRED effective for mss capture on Windows; not tested.

## 12. Error recovery
- VERIFIED tool exceptions are returned to the model as `Error running ...`; bad JSON args handled; `max_steps=30`; UIA `Stale`; mic reopen; overlay/bar re-creation; rotating crash log (`logs.py`); task failure -> "Something went wrong" (`Engine._work`).
- UNKNOWN: no action-level verification beyond the next screenshot.

## 13. Tests
- VERIFIED 138 `def test_` across 11 files; fakes (`FakeExecutor`, `FakeOverlay`, scripted model client) in `tests/conftest.py`; need no display or network. Cover agent loop, safety, tools, elements (fake UIA), monitor, bridges, codex server, parakeet install, commands, engine.
- VERIFIED CI: pytest on Windows+Ubuntu (py3.10, 3.12); desktop job only runs `typecheck` + `oxlint`. Real input, capture, audio and the Electron overlay are untested.
- Tests were NOT run here (no code execution allowed).

## 14. Reusable idea vs copyable
- Ideas: settle-then-screenshot diff loop; streaming tool-call execution; labelled grid for click accuracy; numbered control list (press by id); speculative STT on pause; takeover-pause heuristic; Esc-Esc plus fail-safe; rule+model hybrid confirmation; pointer preview before confirm; keep-last-N screenshots; OS capture exclusion for overlay; subscription-CLI bridge.
- Copyable (MIT, keep notice): `safety.py`, `screen.py`, `agent.Turn`, `monitor.py`, `voice.SilenceDetector`, `ui/overlay.ts`. Windows-first caveat.
- Poor fit for a macOS-native product: UIA code, Squirrel packaging, pyautogui stack (no AX on mac).

## 15. README claims not (fully) backed by source
- "Nothing is stored": images are not persisted, but `engine.py` logs every transcript and task text (`log.info("heard: %s")`, `"task: %s"`) to `~/.opensky/logs/opensky.log`. Partly false.
- "Windows, macOS, Linux": desktop app, UIA, window title, app lookup are Windows-only; README admits no mac/Linux app. Mac permission handling absent.
- "Talk while it works": only steers one loop; no parallel planning. `docs/SKYDIVE.md` marks "start while still talking" as roadmap (honest).
- "Live video": not implemented (screenshots), documented as partial.
- "Real-time safety checks": it is the substring/regex layer above, not a classifier.
- Timing figures ("9 ms vs 365 ms", "0.1 s Parakeet", "0.66 s") are labelled measured; UNKNOWN here (`scripts/bench_stream.py` exists).
- `anthropic` preset goes through Anthropic's OpenAI-compat endpoint; tool/vision parity UNKNOWN.

## Gaps for our purposes
No macOS AX, no continuous video, no TTS, no per-app permission model, no audit trail, single monitor, safety is advisory. Best used as a design reference for the loop, endpointing and confirmation UX.
