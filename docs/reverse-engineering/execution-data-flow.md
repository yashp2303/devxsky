# Execution data flow
## Skydive (as stated; internals UNKNOWN)
mic ─audio tokens→ model ←live video─ desktop; model ─actions→ rebuilt harness → macOS; safeguards inline.
Audio+video share one realtime session (V: "streams real-time audio and images to the model").
## VisionSky (as built)
```
mic → devx-voice (SFSpeech, on-device) ─final text─┐
typed text ────────────────────────────────────────┤
                                                   ▼
                                   Orchestrator (state machine, tokens)
                                                   │ stream-json stdin (incl. mid-task msgs)
                                                   ▼
                                  Claude Code (headless, built-ins denied)
                                                   │ MCP over loopback HTTP + bearer token
                                                   ▼
                    ToolHost → ActionExecutor: classify → [approval] → execute → settle → screenshot
                                                   │ NDJSON stdio
                                                   ▼
                          devx-native (CGEvent / AX / screencapture / Esc+takeover watcher)
     overlay events ─→ transparent overlay window (capture-excluded)    audit ─→ ~/.visionsky/audit.jsonl
```
Audio and visual context cannot share one realtime session through Claude Code; they are separate paths joined at the text/tool boundary. Provider interface (`ai-providers`) reserves `sendAudio/sendVideoFrame` with capability flags so a Gemini-Live/OpenAI-Realtime adapter can later carry both in one session.
