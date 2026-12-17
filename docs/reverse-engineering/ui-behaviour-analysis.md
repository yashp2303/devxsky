# UI behaviour analysis

**Evidence:** The official page gives only: new icon bottom-left of ChatGPT app, Dock icon with hover name, a shortcut, an on-screen stop button, overlays drawn on screen. No screenshot, dimension, font or colour was available to us (see gaps). **All VisionSky visuals are therefore an independent design**, not a reconstruction.

| Aspect | Skydive | VisionSky implementation |
|---|---|---|
| Window model | U | Frameless, translucent (`vibrancy: hud`), always-on-top floating panel 440×560, all Spaces |
| Placement | U | top-right of work area |
| Status | U (stop button V) | state dot (idle/think/wait/bad) + state label + red Stop button always visible |
| Mic states | U | idle / listening (green) / partial transcript line / error toast |
| Error states | U | red inline messages; missing-permission banner at startup |
| Approval | "pause for review" (V) | amber card with reason + Approve/Deny, panel raised on request |
| Settings | U | model, speak replies, overlay colour, approval timeout, voice pause |
| Overlay | circles/highlights/text (V) | full-screen click-through canvas, agent cursor + click pulses, working badge |
Reference screenshot of our panel: `docs/testing/panel.png` (captured by the automated smoke test).
