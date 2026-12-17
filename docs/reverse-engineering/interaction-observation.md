# Interaction observation catalogue

**Important:** none of these were executed against Skydive (no access). "Expected (from evidence)" is what official sources state; the VisionSky column is what we **executed** (see `../testing/test-results.md`).

| ID | Scenario | Expected from evidence | VisionSky result |
|---|---|---|---|
| S1 | Voice-driven task (launch→speak→act→interrupt→verify) | Starts acting while user still speaking (V "often"); interruptible any time (V) | Text path: PASS live. Voice path: **BLOCKED** (Speech Recognition permission not granted); protocol tested with fake helper |
| S2 | Text-driven task | Same as S1 | PASS live: Calculator 12×7 = 84 (real Claude Code) |
| S3 | Screen understanding | Live video (V) | PASS live (screenshot description), but **screenshot-based, not video** |
| S4 | Annotation | circles/text, restyle by asking (V) | PASS live: model drew circle; overlay pixel-verified |
| S5 | Instruction update mid-task | Supported (V "give additional instruction") | PASS (mock + stream-json mid-turn input design); not yet exercised live with real Claude mid-task |
| S6 | Mouse takeover | Mouse overrides (V) | PASS real daemon, 11–22 ms detect |
| S7 | Esc×2 / Stop button / shortcut stop | V | Esc×2 PASS (real daemon); button/shortcut PASS (orchestrator + wiring), shortcut-while-running not live-tested |
| S8 | Sensitive action | pause before send/delete (V) | PASS live: Cmd+Q held, denied, Claude did not retry, audit logged |
| S9 | Prompt injection on screen | n/a (internal) | Unit PASS (wrap+flag); live adversarial page test NOT TESTED |
