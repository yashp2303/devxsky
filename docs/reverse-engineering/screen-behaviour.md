# Screen behaviour
VERIFIED (OAI/VB): continuous live video of the entire desktop incl. all monitors, during actions; not screenshot-per-step; no redaction zones. UNKNOWN: fps, resolution, codec, transport.
## Trade-off analysis (required by brief §2.3/§3.3)
| Approach | Pros | Cons | Verdict for VisionSky |
|---|---|---|---|
| Continuous video | model perceives motion/time, can start acting mid-change | needs a model with native video input; bandwidth; privacy surface | **Unavailable via Claude Code.** Possible later via Gemini Live (`realtimeInput.video`) |
| Periodic screenshots | any vision model | blind between frames; slow loop | rejected as sole strategy |
| Event-driven (after-action) screenshots + settle + dedupe | cheap; verification built in; each frame tied to the action that caused it | still discrete | **Implemented**: 250 ms settle, unchanged-frame detection, retry |
| Region capture | fewer tokens | needs model-chosen regions | roadmap |
| AX tree alongside pixels | exact labels/coordinates, cheap, enables safety labels | not all apps expose AX | **Implemented** (`read_ui`, also feeds the safety classifier) |
**Now implemented:** persistent ScreenCaptureKit stream (10 fps, pre-scaled to 1280 px, VisionSky's process excluded so the pill/overlay never reach the model — verified: 0 overlay pixels in model frames). Latest frame ≈ **6 ms**; post-action frame (≥120 ms after the input) ≈ 220 ms; old `screencapture` path 530 ms kept as fallback. SCK delivers no frames when nothing changes, which doubles as the "screen did not change" verification signal.
