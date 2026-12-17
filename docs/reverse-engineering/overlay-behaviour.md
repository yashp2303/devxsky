# Overlay behaviour
VERIFIED (OAI): draws graphics/annotations over the screen (circle where to click), highlights and text; user can ask to change text/background colour. UNKNOWN: rendering style, persistence/timing.
**Reference:** open-skydive-class overlays — OpenDive (buddy cursor, pill, captions, user ink; capture excludes own windows), Abhishek764/opensky (click-through canvas, `setContentProtection`), Spacedive (click-through pointer/caption/highlight panels).
**VisionSky:** transparent, focusable:false, `setIgnoreMouseEvents(true)`, `setContentProtection(true)` (excluded from capture → no recursive self-observation; the assistant panel also protected). Shapes: circle, box, arrow, text, caption; colour from settings or per-call. TTL 8 s (captions 12 s). Verified by pixel-bbox test.
Not verified: that `setContentProtection` actually removes the overlay from `screencapture` output (needs a visual capture diff — listed in test-results as NOT TESTED).
