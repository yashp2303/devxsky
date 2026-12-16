# Steelman-Labs_open-skydive

Source: https://github.com/Steelman-Labs/open-skydive (shallow clone, nothing executed).
Labels: VERIFIED = source seen, INFERRED = reasoned from source, UNKNOWN = not determinable here.
Key limitation: the `dexter/` git submodule (`.gitmodules` -> github.com/Steelman-Labs/dexter) is EMPTY in this clone. All screen capture, input injection, the Dexter VLA client and the session/batch player live there, so those parts are UNKNOWN at source level.

## 1. Language, framework, deps
- VERIFIED Python 3.13 only (`requires-python >=3.13,<3.14`), `uv`, hatchling, PySide6 (Qt Quick/QML) UI, pydantic v2, httpx, numpy, Pillow.
- VERIFIED mac-only: `dexter-adapter-mac`, `pynput`, `pyobjc-framework-Cocoa`, `parakeet-mlx` (MLX, Apple silicon). Optional extras `gigaam[torch]` (pinned git rev), `mlx-whisper`. `webrtcvad-wheels` for VAD.
- VERIFIED path deps `dexter-interfaces`, `dexter-client`, `dexter-adapter-mac` from the submodule (`[tool.uv.sources]`). An import-linter contract forbids private Steelman packages.
- Size: ~7.5k lines Python in `src/open_skydive` (`agent/task.py` 995, `desktop.py` 987, `app.py` 847).

## 2. Licence
- VERIFIED Apache-2.0 (`pyproject.toml`, `LICENSE` is the stock text; the appendix placeholder `Copyright [yyyy] [name of copyright owner]` is unfilled).
- UNKNOWN licence of the Dexter submodule and of the Dexter-1 model weights (not present).
- Apache-2.0 allows copying with notice and a statement of changes; includes a patent grant.

## 3. Entry point and init trace
- VERIFIED script `open-skydive = open_skydive.app:main` (click command).
- VERIFIED `main()`: `hold_single_instance` (lock file) -> `Settings.load()` (pydantic-settings from `.env`; requires `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`) -> `name_process` -> `QApplication` -> `Mac()` -> `load_prompt`/`reply_schema` -> `open_transcriber` (loads the STT backend) -> `Panel`, `Tray`, `App(...)`; `make_task` builds `Task(Desktop(...), Model(...), Conversation, ...)` per task -> `app.start()`.
- VERIFIED `App.start()`: shows panel/tray, background Dexter health check (`dexter_status.check_dexter`), requests Dexter + microphone permissions (`PermissionsNeeded`), `Mac.start()` (needs Input Monitoring, installs pynput listener and Quartz mouse tap).
- VERIFIED threading: Qt main thread for UI; each task has its own asyncio loop on another thread; instructions enter via an inbox, events return via Qt signals (README, `Task.run`).

## 4. Voice / audio flow
- VERIFIED toggle with right Option (`LISTEN_SHORTCUT=alt_r`, `ShortcutTap` in `adapters/mac.py`); mic via `QAudioSource` (`voice/microphone.py`), `PcmConverter` to 16 kHz mono int16.
- VERIFIED `UtteranceSegmenter`: webrtcvad (aggressiveness 3, 30 ms frames, 90 ms preroll, 150 ms min speech) emits periodic snapshots (`SNAPSHOT_INTERVAL_MS=300`, `PAUSE_SNAPSHOT_MS=90`), end after `END_PAUSE_MS=700`.
- VERIFIED streaming-style STT: `voice/transcription.py` re-decodes the whole utterance on each snapshot and commits only words two consecutive decodes agree on (`_agree`, `_common_prefix`, `_follow_committed`); dedupe of repeats; buffer trimmed at 15 s. Backends: parakeet-mlx, mlx-whisper, GigaAM (true streaming, 640 ms context, `e2e` head) in `voice/backends/`.
- VERIFIED `voice/endpoint.py` cuts instructions at sentence endings/stable punctuation, avoids cutting on unfinished words (English+Russian lists), handles correction markers and filler; each sentence becomes an `Instruction` sent while the user keeps talking.
- VERIFIED local-only STT (no audio sent to the LLM). VERIFIED audio WAVs ARE written to disk by `session_record.audio` (see 10).
- VERIFIED the LLM prompt tells the model speech is mis-heard and must be repaired (`agent/prompt.md`).
- VERIFIED no TTS found.

## 5. Screen capture flow
- INFERRED capture is by Dexter, not this repo: `Observation.fetch_frame` -> `Frame` (`dexter_client`), `Frame.jpeg` sent to the planner (`task._read_screen`, `Conversation.messages(state, jpeg)`). One screenshot per planning turn plus a text state (pointer status, batch steps, window list, results).
- INFERRED continuous video exists only on the Dexter side: `prompt.md` says Dexter "watches the screen as a video stream and reacts in about 100 ms", `LinkLoss.KEEP_LOCAL` and `CaptureRestarted` events are used. The streaming implementation is UNKNOWN (submodule absent).
- VERIFIED the planner can zoom: reply field `look` {x,y,w,h} makes the next screenshot a magnified crop (`desktop.Desktop.look`, `area_of`). Staleness guard `StaleFrame` if the display changed.
- VERIFIED the planner only ever sees images as JPEG data URLs; `Observation.key` hashes the image to detect duplicate states.
- UNKNOWN multi-monitor behaviour (`session.displays()[0]` is used everywhere -> INFERRED first display only).

## 6. Computer-use execution
- VERIFIED two execution layers. (a) `pointer` action: natural-language instruction ("Click the \"Apply\" button") run by Dexter-1 0.8B VLA via `HeldPointer`/`pointer.py` with timeout, idle timeout and retries (`DEXTER_POINTER_*`, never auto-retried after a press/scroll). (b) raw `click`, `drag`, `move`, `scroll`, `type`, `press_key`, `wait`, `confirm` in pixels (`agent/reply.py` models, `desktop.py` `Held*` wrappers around `dexter_client` actions).
- VERIFIED batches: the planner submits a batch; Dexter plays it without a model call per step; planner edits queued steps by id (`edit`), `stop_batch`, `continue`, `ask`, `say`, `finish`.
- VERIFIED actions are parsed while the reply streams: `reply.streamed_submit`/`closed_actions`, `Task._stream_actions`; stale-revision streams are withheld.
- VERIFIED a typing hold: keyboard actions wait while the user types in the panel (`ActionHold`, `Desktop.hold_keyboard`).
- UNKNOWN low-level input implementation (CGEvent vs AX) is in `dexter_adapter_mac` (absent). No AX tree reading in this repo's own code.
- Dexter is optional: with `DEXTER_SERVER_URL` empty the agent clicks by pixel (`dexter_line`).

## 7. AI providers and transport
- VERIFIED planner = any OpenAI-compatible Responses API (`agent/model.py`: POST `{base}/responses`, `stream=True`, SSE events `response.output_text.delta` etc., `store=False`, `include=["reasoning.encrypted_content"]`, `text={"format": json_object}`). Reasoning items are replayed. Extra params via `OPENAI_MODEL_PARAMS`.
- VERIFIED retry: exponential backoff 0.5 -> 8 s with jitter, honours `Retry-After`, retries 408/409/429/5xx (`MODEL_RETRIES=2`); `ReplyCut` for truncated streams.
- VERIFIED four model purposes: `turn`, `reconcile` (merge concurrent proposals), `summary` (history compaction), `verdict` (classify spoken approve/reject).
- VERIFIED up to `MAX_MODEL_CALLS=2` concurrent planner requests; `plan.py` reconciles overlapping proposals by plan-item/action ids; late replies are superseded (`calls.check_to_supersede`).
- VERIFIED Dexter: WebSocket to `DEXTER_SERVER_URL` (`ServerAddress`), optional `DEXTER_API_KEY`; local MLX server or GPU box. Protocol/weights UNKNOWN.

## 8. Interruption handling
- VERIFIED double Escape (`EscapePair`, `STOP_WINDOW_S`) -> `App.stop`: clears UI, mutes mic, `Task.stop`, `Desktop.stop_batch`, adds a "user stopped" note to the conversation; late transcripts cannot restart the task.
- VERIFIED user takeover: `open_session(..., takeover_s=TAKEOVER_S)` and `UserTookControl` ends the task without stopping the batch cleanly (`Task._drive`). Detection logic is in Dexter (UNKNOWN).
- VERIFIED barge-in is a first-class design: new speech is appended while earlier planning/execution continues; question/approval answers are bound to a specific `question_id` so a late answer cannot approve a replacement (`ApprovalStale`).
- VERIFIED `Gate.wait(stopped)` cancels pending approvals on stop.

## 9. Permissions
- VERIFIED requests Dexter permissions (`ensure_permissions`), Input Monitoring (`QuartzInputMonitoring`, `InputMonitoringMissing`), microphone (`Microphone.request_permission`, `NSMicrophoneUsageDescription` set in `name_process`). Startup errors are shown in the panel, app stays inert.
- VERIFIED stable code-signing: `signing.py` creates a local self-signed identity, `bundle.py` builds `~/Applications/OpenSkydive.app` so TCC grants survive rebuilds.
- UNKNOWN which Screen Recording / Accessibility checks Dexter performs.

## 10. Safety and confirmation gating
- VERIFIED confirmation is model-initiated: the planner wraps an irreversible step in a `confirm` action (`question` + one `action`; prompt rules in `prompt.md` "Permission"). `ConfirmedAction.run` blocks on a `Gate` until approved; reject drops the rest of the batch (`Desktop.reject` -> `stop_batch`).
- VERIFIED approval hardening: the user answers in speech, an LLM `verdict` call classifies approve/reject/unclear (answer treated as data); approval is rejected as stale if the display changed (`Desktop.approve`) and focus is restored first (`_prepare_approved`).
- VERIFIED there is NO rule-based gate (no destructive-keyword or app filter) in this repo; the only defence is the model deciding to emit `confirm` (INFERRED weakness).
- VERIFIED prompt-injection: prompt says screen text is data; no technical filter.
- VERIFIED `refusing_bad_actions`/`ActionRefused` validates actions (bounds, stale frame). Pydantic strict models reject malformed replies.
- VERIFIED privacy: `session_record.py` ALWAYS writes `tmp/sessions/<session>/events.jsonl`, `images/*.jpg` (every screenshot sent to the model, `Model` -> `record.image`) and `audio/utterance_N.wav`. README warns recordings may be private. No setting to disable was found.

## 11. Overlay / annotation
- VERIFIED a Qt panel (`panel/Input.qml`), notices (`Notifications.qml`) and cursor-adjacent caption (`Caption.qml`), all frameless, always-on-top, `Qt.WindowTransparentForInput`. Shows listening/working state, steps list, questions with choices, approvals, partial speech.
- VERIFIED `adapters/panel_mouse.py`: a Quartz `CGEventTap` (kCGEventTapOptionDefault) routes real user clicks on panel controls to the panel and lets agent clicks fall through (`ClickRouter`, `own_pid`).
- VERIFIED NO drawing/annotation on the user's screen (no circles/arrows/highlights). Overlay is status UI only.
- UNKNOWN how panel windows are excluded from capture: no `sharingType`/exclusion code in this repo; README says the agent does not see them (INFERRED: done in Dexter's window-list/capture).

## 12. Error recovery
- VERIFIED model retries (`MODEL_RETRIES`); stream cut handling; pointer retries and idle replays; failed pointer action holds later steps (`ActionHold`) until an `edit`; `Desktop` link loss policy `KEEP_LOCAL`; Dexter health bubble at startup; mic loss messages; stuck-task notice (`_notify_stuck_task`); single-instance lock; closing waits `SHUTDOWN_WAIT_S=10`.
- VERIFIED completion check: planner must verify each plan item on a screenshot before `finish`; unread results block completion.

## 13. Tests
- VERIFIED 838 `def test_` over 30+ files (pytest, pytest-qt, pytest-timeout) covering agent task/plan/reply/conversation/model, voice endpoint/transcription/backends, panel, mac adapter, signing, settings, session record. Includes permutation test of all 120 reply orders for the drawing scenario (`tests/agent/test_task.py`).
- VERIFIED some tests import `dexter_client`, `vla_client` and a fake server from `dexter/tests/client`, so they cannot run without the submodule. `ruff`, `ty`, `import-linter`, pre-commit configured.
- CI delegates to a private shared workflow (`Steelman-Labs/.github/...@main`, runner `steelman-cpu`): UNKNOWN content.
- Tests were NOT run here.

## 14. Reusable idea vs copyable
- Ideas: dual-layer planner + fast VLA executor; batch with queued, id-addressed edits; streaming action extraction from partial JSON; concurrent planning with plan-revision reconcile; speech commit by two-decode agreement; sentence endpointing for LLM units; bound approvals (question id, display check); LLM verdict for spoken approval; panel click-through router; signed local bundle for stable TCC.
- Copyable (Apache-2.0, keep notice/NOTICE, mark changes): `voice/*`, `agent/reply.py`, `agent/plan.py`, `agent/model.py`, `agent/prompt.md`, `panel/*.qml`, `adapters/panel_mouse.py`, `signing.py`, `bundle.py`. Skip anything importing `dexter_*`/`vla_*` unless the submodule licence is verified.
- Constraint: needs Apple silicon, Python 3.13 and a Dexter server for the headline "fast pointer" behaviour.

## 15. README claims not (fully) backed by this repo's source
- "Dexter-1 0.8B executes the mouse actions", "video stream", "~100 ms": no Dexter code present; only the client-side contract is visible. README says the MLX server has 700 ms+ round trip and gestures can fail.
- "The panel ... visible only to you; the agent does not see them": no capture-exclusion code here (UNKNOWN, see 11).
- "Audio stays on this Mac" is true of STT, but `session_record` stores audio and screenshots locally by default; screenshots go to the configured LLM endpoint.
- "Interrupting by Escape twice", "agent questions", "approvals": VERIFIED (sections 8, 10).
- "Concurrent execution - agent can start working before you finish speaking": VERIFIED in code (streamed actions, early instruction submit).
- "Mac app" via `bundle`: VERIFIED but depends on the checkout and its venv (CLAUDE.md), not standalone.
- CI claims ("code hound", private workflows) not inspectable.

## Gaps for our purposes
No AX/UI-tree perception in-repo, no on-screen annotations, no rule-based safety net, default-on recording of images/audio, hard dependency on an external VLA server for the pointer path, Apple-silicon only, submodule needed for tests.
