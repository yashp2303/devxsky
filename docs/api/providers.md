# Provider integration
`AgentProvider` (`packages/ai-providers/src/index.ts`): `connect · disconnect · sendText · sendAudio · sendVideoFrame · interrupt · reconnect`, `events` stream (`text`, `tool_use`, `turn_done`, `session`, `error`), and `capabilities` flags. Tool execution is not on the provider: tools are served by the MCP `ToolHost` (`executeTool` equivalent) so every provider shares one safety path.
| Provider | Status | liveAudio | liveVideo | image | midTask msgs | Notes |
|---|---|---|---|---|---|---|
| `claude-code` | **implemented, live-verified** | ✗ | ✗ | ✓ (tool results) | ✓ (stream-json stdin) | interrupt = kill + `--resume` |
| `mock` | implemented, used by 27 tests | ✗ | ✗ | ✓ | ✓ | deterministic scripts |
| Gemini Live | **not implemented** (would be the first to unlock native audio+video) | | | | | spec'd in roadmap |
| OpenAI Realtime | not implemented | | | | | |
| Ollama (local) | not implemented | | | | | needs a vision+tool model |
Calling `sendAudio`/`sendVideoFrame` on a provider without the capability throws `UnsupportedCapability`.
