import type { DevxApi, Settings } from '../shared/ipc';
declare const devx: DevxApi;
type A = { id: string; type: string; [k: string]: any };
const cv = document.getElementById('c') as HTMLCanvasElement, g = cv.getContext('2d')!;
const cap = document.getElementById('cap')!, badge = document.getElementById('badge')!;
let items = new Map<string, A>(); let color = '#ff3b6b'; const pulses: Array<{ x: number; y: number; t0: number }> = [];
let capTimer: any, active = false;
// Agent cursor: the VisionSky mark (glowing blue cloud + dark pointer) glides to each target and bounces on click.
// The pointer's tip is the hotspot, so the tip lands exactly on the clicked point.
const cur = { x: -100, y: -100, fx: -100, fy: -100, tx: -100, ty: -100, t0: 0, dur: 160, clickAt: 0, visible: false, lastAt: 0 };
function moveCursor(x: number, y: number, click: boolean) {
  const now = performance.now();
  if (!cur.visible) { cur.x = cur.fx = x - 40; cur.y = cur.fy = y - 40; }   // first appearance: slide in from up-left
  else { cur.fx = cur.x; cur.fy = cur.y; }
  cur.tx = x; cur.ty = y; cur.t0 = now; cur.visible = true; cur.lastAt = now;
  const dist = Math.hypot(cur.tx - cur.fx, cur.ty - cur.fy); cur.dur = Math.min(220, 90 + dist * 0.12);
  if (click) cur.clickAt = now + cur.dur;
}
// Drawn once in the app icon's own coordinates (scripts/make-icon.swift, origin = cloud centre, y down) and reused.
const CK = 0.066;                         // icon units → CSS px: the cloud is ≈ 48 px wide on screen
const TIP = { x: -70, y: -95 };           // pointer tip relative to the cloud centre (icon units)
const HALF = 410;                         // sprite half-size (icon units), room for the glow
const sprite = (() => {
  const r = Math.max(2, devicePixelRatio || 1), W = Math.ceil(2 * HALF * CK * r);
  const c = document.createElement('canvas'); c.width = c.height = W; const x = c.getContext('2d')!;
  x.setTransform(r * CK, 0, 0, r * CK, W / 2, W / 2);
  const R = 250, rr = 132;
  const lobes = Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4 + Math.PI / 8; return [Math.cos(a) * (R - 18), Math.sin(a) * (R - 18)] as const; });
  const cloud = () => { x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); for (const [lx, ly] of lobes) { x.moveTo(lx + rr, ly); x.arc(lx, ly, rr, 0, Math.PI * 2); } };
  // soft dark drop shadow (readable on white pages) + blue glow
  x.save(); cloud(); x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = 5 * r; x.shadowOffsetY = 1.5 * r; x.fillStyle = '#4f86ff'; x.fill(); x.restore();
  x.save(); cloud(); x.shadowColor = 'rgba(90,166,255,.8)'; x.shadowBlur = 7 * r; x.fillStyle = '#66a8ff'; x.fill(); x.restore();
  // outer rim: stroke every lobe, the body fill then hides the inner strokes
  cloud(); x.lineWidth = 14; x.strokeStyle = 'rgba(255,255,255,.7)'; x.stroke();
  const gr = x.createRadialGradient(-40, -120, 10, 0, 0, R + rr);
  gr.addColorStop(0, '#9eebff'); gr.addColorStop(0.55, '#5c9eff'); gr.addColorStop(1, '#3866fa');
  cloud(); x.fillStyle = gr; x.fill();
  // dark rounded pointer (same shape as the icon)
  const P = (px: number, py: number): [number, number] => [TIP.x + px * 7.2, TIP.y + py * 7.2];
  x.beginPath(); x.moveTo(...P(0, 0)); x.lineTo(...P(25, 10.5)); x.quadraticCurveTo(...P(14.5, 13.5), ...P(13, 14)); x.quadraticCurveTo(...P(11.5, 16), ...P(10, 26)); x.closePath();
  x.lineJoin = 'round'; x.lineWidth = 40; x.strokeStyle = '#26436e'; x.stroke(); x.fillStyle = '#26436e'; x.fill();
  return { c, size: W / r };
})();
function pointer(x: number, y: number, scale: number) {
  g.save(); g.translate(x, y); g.scale(scale, scale);
  g.drawImage(sprite.c, -(HALF + TIP.x) * CK, -(HALF + TIP.y) * CK, sprite.size, sprite.size);
  g.restore();
}
function resize() { const r = devicePixelRatio; cv.style.width = innerWidth + "px"; cv.style.height = innerHeight + "px"; cv.width = innerWidth * r; cv.height = innerHeight * r; g.setTransform(r, 0, 0, r, 0, 0); }
addEventListener('resize', resize); resize();
function arrow(x: number, y: number, x2: number, y2: number) { const a = Math.atan2(y2 - y, x2 - x); g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke(); g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - 16 * Math.cos(a - .4), y2 - 16 * Math.sin(a - .4)); g.lineTo(x2 - 16 * Math.cos(a + .4), y2 - 16 * Math.sin(a + .4)); g.closePath(); g.fill(); }
function frame(now: number) {
  g.clearRect(0, 0, innerWidth, innerHeight); g.lineWidth = 4; g.font = '600 15px -apple-system'; g.lineCap = 'round';
  for (const a of items.values()) {
    const c = a.color || color; g.strokeStyle = c; g.fillStyle = c; g.shadowColor = c; g.shadowBlur = 12;
    if (a.type === 'circle') { g.beginPath(); g.arc(a.x, a.y, a.r, 0, 7); g.stroke(); }
    else if (a.type === 'box') g.strokeRect(a.x, a.y, a.w, a.h);
    else if (a.type === 'arrow') arrow(a.x, a.y, a.x2, a.y2);
    else if (a.type === 'text') { g.shadowBlur = 0; g.fillStyle = 'rgba(15,16,24,.8)'; const w = g.measureText(a.text).width + 16; g.fillRect(a.x, a.y - 18, w, 26); g.fillStyle = '#fff'; g.fillText(a.text, a.x + 8, a.y); }
    if (a.label && a.type !== 'text') { g.shadowBlur = 0; g.fillStyle = c; g.fillText(a.label, a.x + 6, (a.y ?? 0) - 10 - (a.r ?? 0)); }
  }
  g.shadowBlur = 0;
  for (let i = pulses.length - 1; i >= 0; i--) { const p = pulses[i]!, k = (now - p.t0) / 500; if (k < 0) continue; if (k > 1) { pulses.splice(i, 1); continue; } g.strokeStyle = 'rgba(255,255,255,' + (0.85 * (1 - k)) + ')'; g.lineWidth = 2.5; g.beginPath(); g.arc(p.x, p.y, 6 + 26 * k, 0, 7); g.stroke(); }
  if (cur.visible) {
    const k = Math.min(1, (now - cur.t0) / cur.dur), e = 1 - Math.pow(1 - k, 3);          // ease-out glide
    cur.x = cur.fx + (cur.tx - cur.fx) * e; cur.y = cur.fy + (cur.ty - cur.fy) * e;
    const c = (now - cur.clickAt) / 220; const press = c >= 0 && c < 1 ? 1 - 0.18 * Math.sin(Math.PI * c) : 1;   // click bounce
    pointer(cur.x, cur.y, press);
    if (!active && now - cur.lastAt > 1500) cur.visible = false;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
void devx.getSettings().then((s: Settings) => { color = s.overlayColor; });
devx.onEvent((e: any) => {
  if (e.t === 'annotation') {
    if (e.op === 'add') { const a = e.annotation as A; if (a.type === 'caption') { cap.textContent = a.text; cap.style.display = 'block'; clearTimeout(capTimer); capTimer = setTimeout(() => cap.style.display = 'none', 12000); } else items.set(a.id, a); }
    else if (e.annotation?.id) items.delete(e.annotation.id); else { items.clear(); cap.style.display = 'none'; }
  } else if (e.t === 'cursor') { const click = e.kind !== 'move'; moveCursor(e.x, e.y, click); if (click) pulses.push({ x: e.x, y: e.y, t0: performance.now() + cur.dur }); }
  else if (e.t === 'settings') color = e.settings.overlayColor;
  else if (e.t === 'state') { active = !['IDLE', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(e.state); if (!active) cur.lastAt = performance.now(); badge.style.display = active ? 'block' : 'none'; badge.textContent = e.state === 'WAITING_FOR_APPROVAL' ? '⏸ Waiting for your approval' : e.state === 'INTERRUPTED' ? '✋ You have control' : 'VisionSky is controlling your Mac · move the mouse or double-tap Esc to stop'; }
});
