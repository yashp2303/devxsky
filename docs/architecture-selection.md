# Architecture selection

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| **AI brain** (user requirement) | **Claude Code headless** (`-p --input-format stream-json`), tools via MCP | direct Anthropic API; Gemini Live; OpenAI Realtime | User asked to run on their Claude Code. Gives agent loop, vision, tool calling, mid-turn user messages, `--resume`. **Cost:** no audio/video input, ~7–8 s startup to first action |
| Tool transport | MCP streamable-HTTP, loopback, bearer token, in the app process | stdio MCP child process | Shares the in-process kill-switch, approval broker, overlay, native daemon; stdio child could not reach the Electron UI |
| Shell | Electron 33 | Tauri | Brief preference; transparent click-through + capture-protected windows are mature in Electron. Tauri would cut size but needs Rust bridge for the same |
| Renderer | vanilla TS (esbuild) | React | Two tiny screens; React adds bundler/runtime for no gain. Revisit if UI grows |
| Native layer | one Swift daemon (NDJSON stdio) + separate voice helper | per-call CLI; N-API addon; cliclick | Persistent state needed for takeover/Esc watching; no node-gyp; only needs `swiftc` |
| Capture | **ScreenCaptureKit persistent stream** (fallback `screencapture`) | per-call screenshots | 6 ms latest frame vs 350–530 ms; excludes own windows; frame timestamps give post-action verification |
| Input | CGEvent (pixel) + AX read | AX actions first (DiveSky) | Universal; AX action coverage patchy |
| Voice in | on-device SFSpeechRecognizer | Whisper/Groq cloud STT | Private, no key. (Groq key exists locally but would upload audio) |
| Safety | deterministic classifier in executor + approval broker + native-level yield | prompt-only (spacedive/opendive) | A rule the model cannot talk its way around |
| Provider abstraction | `AgentProvider` + capability flags | single provider | Unsupported capabilities throw `UnsupportedCapability`; mock provider for deterministic tests |
| Agent runtime | TypeScript in-process | Rust/Python sidecar | One language with the UI, no extra IPC hop |
| Monorepo | npm workspaces, path aliases | pnpm/turbo | Fewest moving parts |
| Voice timing | early dispatch of stable partials (`UtteranceRouter`) | wait for end-of-utterance | Matches Skydive's "starts before you finish"; risk of acting on a half sentence mitigated by steering updates + safety gate |
| Simple commands | deterministic fast path through the same executor | always ask the model | ~160 ms vs 3–8 s; DiveSky-style router; misses fall back to Claude with context |
| Clicking | AX click-by-label first, pixels second | pixels only | exact centres, works in Electron/Chromium via AXManualAccessibility |
