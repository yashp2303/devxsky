# Target product analysis — OpenAI Skydive

**Target identified:** OpenAI *Skydive*, announced 2026-12-14, a voice/text computer-control mode built into the ChatGPT desktop app for macOS (Pro outside EEA/UK/CH; Business Premium). Windows "soon".

## Evidence sources actually used
| ID | Source | Type |
|---|---|---|
| OAI | https://openai.com/index/meet-skydive/ | Official page (fetched) |
| VB | VentureBeat, Carl Franzen, 2026-12-14 (press briefing + spokesperson emails) | Journalism / exec quotes |
| TLDR | ai-tldr.dev/releases/openai-skydive | Third-party summary |
| GH | 6 open-source "Skydive-alike" repos, cloned and read | Source code (see `repos/`) |

**Not used / not possible:** the YouTube demo (PTuBIC_1tmc) was **not watched** — no video-ingest tooling in this session; hands-on testing of Skydive is **not possible** (requires ChatGPT Pro/Business Premium); OpenAI Help Center article and Terra system-card appendix were not fetched. Everything marked VERIFIED below means "stated on the official page or seen in source", not "tested by us".

## What Skydive is (VERIFIED from OAI unless noted)
- Speak or type; switch within a session; first step often starts before the user finishes speaking.
- Voice enters the model as a **stream of audio tokens** (no separate STT hop).
- **Continuous live video of the whole desktop**, also during actions — not screenshot-per-step.
- Clicks, types, scrolls, navigates between apps; draws overlays (circles, highlights, text); mouse speed adjustable ("will").
- Stop: on-screen stop button, double-tap Escape, or the start shortcut. Moving the mouse takes control. "Always prioritize user inputs over agent inputs."
- Pauses a few seconds before consequential actions (sending messages, permanently deleting files). Real-time safeguards can block output/actions.
- Does not store screen video/images/mic audio; flags may retain transcript + text screen summary + action record (30 days per VB spokesperson).
- Permissions: Screen Recording + Accessibility (VB, spokesperson). Sees all windows and monitors; no redaction zones.
- Model: GPT-6.1 Terra; no model choice. Speed claims (10×/17×/26×; ~2 min vs 11 min OSWorld task) are OpenAI's own, unverified independently.

## Implication for VisionSky
Skydive's headline capability depends on a **proprietary natively audio+video-streaming model and rebuilt inference stack**. VisionSky cannot reproduce that; it must use publicly available realtime APIs (Gemini Live accepts audio + video frames in one session; OpenAI Realtime accepts audio + images). See `execution-data-flow.md` and `../architecture-selection.md`.
