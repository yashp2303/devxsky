# Security model
**Trust boundaries:** user ⟶ panel (trusted) · screen content, AX labels, web/email text (UNTRUSTED data) · Claude Code (semi-trusted: its tools are restricted to VisionSky's MCP tools) · native daemon (trusted, local).
- Electron: `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`, strict CSP, all IPC payloads zod-validated with `.strict()` (verified by test: 4/4 malformed calls rejected; renderer has no `require`/`process`).
- MCP host: binds 127.0.0.1 on a random port, 24-byte random bearer token per run, 401 otherwise (tested). Token is written only to a 0600 temp config.
- Claude Code built-ins denied: Bash, Edit, Write, MultiEdit, NotebookEdit, WebFetch, WebSearch, Read, Glob, Grep, Task, Agent, TodoWrite; `--strict-mcp-config`.
- Untrusted-content handling and injection flagging: `safety/wrapUntrusted`. **Not a complete defence** — a determined injection in a screenshot *image* is not detected (only AX/text is scanned).
- Privacy: screenshots are deleted after read, never logged; audit log has action kinds, args (typed text truncated), outcomes — no screen/audio. Screenshots do leave the machine to Anthropic via Claude Code (inherent to this provider). Voice audio stays on-device.
- Secrets: none in source; `.env.example` lists optional keys; no keys are required for the Claude Code path (uses the user's existing login).
- Permissions: Screen Recording + Accessibility (same as Skydive per VB). Speech Recognition + Microphone for voice.
- Known gaps: classifier is rule-based; approval timeout default 30 s then deny; takeover heuristics can false-positive on thinking-time mouse movement; no per-app allowlist UI yet; `--permission-mode default` relies on `--allowedTools` for headless approval.
