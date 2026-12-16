import type { DevxApi } from '../shared/ipc';
declare const devx: DevxApi;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const label = $('label'), input = $<HTMLInputElement>('input'), wave = $('wave'), appr = $('appr');
const bars = [...wave.querySelectorAll('i')] as HTMLElement[];
const IDLE = 'Control computer';
let issuePane: 'speech' | 'microphone' | null = null, issueRetry = false, partialTimer: ReturnType<typeof setTimeout> | null = null;
let approvalId: string | null = null, state = 'IDLE', stream = '', holdUntil = 0, level = 0, muted = false, listening = false;

function show(text: string, cls = '', holdMs = 0) {
  if (Date.now() < holdUntil && !holdMs) return;
  label.textContent = text || IDLE; label.title = text; label.className = text ? cls : 'dim';
  if (holdMs) holdUntil = Date.now() + holdMs;
}
show('');
function inputMode(on: boolean) {
  input.style.display = on ? 'block' : 'none'; label.style.display = on ? 'none' : 'block';
  void devx.setInputMode(on); if (on) setTimeout(() => input.focus(), 10); else input.value = '';
}
label.onclick = () => {
  if (label.classList.contains('clk')) {
    if (issuePane) void devx.openPane(issuePane); else if (issueRetry) void devx.retryVoice();
    clearIssue(); return;
  }
  inputMode(true);
};
function clearIssue() { issuePane = null; issueRetry = false; holdUntil = 0; show(''); }
// last ~40 chars of the live transcript, fading in from the left
function tail(t: string, n = 40) { const s = t.replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; const c = s.slice(-n), i = c.indexOf(' '); return '…' + (i > 0 && i < n - 8 ? c.slice(i + 1) : c); }
function showPartial(text: string) {
  const t = tail(text); show(t, t.startsWith('…') ? 'live part trunc' : 'live part');
  if (partialTimer) clearTimeout(partialTimer);
  partialTimer = setTimeout(() => { if (label.classList.contains('part')) { holdUntil = 0; show(''); } }, 2500);   // utterance ended without a final → back to idle
}
input.onkeydown = e => {
  if (e.key === 'Enter' && input.value.trim()) { const t = input.value.trim(); inputMode(false); show(t, 'live', 1500); void devx.submit(t); }
  if (e.key === 'Escape') inputMode(false);
};
input.onblur = () => { if (!input.value) inputMode(false); };
$('stop').onclick = () => { inputMode(false); void devx.endSession(); };
const mic = $('mic');
function showMuted(m: boolean) { muted = m; wave.classList.toggle('muted', m); mic.classList.toggle('muted', m); mic.title = m ? 'Unmute microphone (⌘⇧M)' : 'Mute microphone (⌘⇧M)'; if (m) show('Microphone muted', 'live', 1500); }
mic.onclick = async () => showMuted(await devx.toggleMute());
wave.onclick = async () => showMuted(await devx.toggleMute());
$('allow').onclick = () => { if (approvalId) void devx.approve(approvalId, true); };
$('deny').onclick = () => { if (approvalId) void devx.approve(approvalId, false); };

// Waveform: driven by real mic level while listening; gentle idle motion while the agent works.
const phase = [0, 1.3, 2.1, 0.7];
function tick(t: number) {
  const working = ['THINKING', 'EXECUTING', 'OBSERVING'].includes(state);
  bars.forEach((b, i) => {
    let h = 6;
    if (!muted && listening) h = 6 + Math.min(20, level * 900 * (0.6 + 0.4 * Math.sin(t / 90 + phase[i]!)));
    if (working) h = Math.max(h, 8 + 8 * (0.5 + 0.5 * Math.sin(t / 160 + phase[i]! * 1.7)));
    if (!listening && !working) h = [10, 18, 12, 8][i]!;           // static icon, as in the reference
    b.style.height = `${h.toFixed(1)}px`;
  });
  level *= 0.85; requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

const verb: Record<string, string> = { click: 'Clicking', double_click: 'Double-clicking', right_click: 'Right-clicking', type: 'Typing', key: 'Pressing', scroll: 'Scrolling', drag: 'Dragging', open_app: 'Opening', move: 'Moving', annotate: 'Showing', batch: 'Working', read_ui: 'Reading the screen', screenshot: 'Looking' };
devx.onEvent((e: any) => {
  switch (e.t) {
    case 'state':
      state = e.state; document.body.classList.toggle('busy', ['THINKING', 'EXECUTING', 'OBSERVING', 'WAITING_FOR_APPROVAL'].includes(state));
      if (state === 'THINKING') { stream = ''; show('Thinking…', 'live'); }
      if (state === 'INTERRUPTED') show('You have control — speak or type to continue', 'live', 4000);
      if (state === 'PAUSED') show('Paused', 'live', 2000);
      if (state === 'FAILED') show(e.detail ? `Couldn't finish: ${String(e.detail).slice(0, 120)}` : 'Something went wrong', 'err', 6000);
      if (state !== 'WAITING_FOR_APPROVAL') { appr.style.display = 'none'; wave.style.display = 'flex'; approvalId = null; }
      if (['COMPLETED', 'CANCELLED'].includes(state) && Date.now() > holdUntil) setTimeout(() => { if (!['THINKING', 'EXECUTING'].includes(state) && Date.now() > holdUntil) show(''); }, 4000);
      break;
    case 'assistant_text':
      if (e.final) { stream = ''; show(e.text, 'live', 5000); } else { stream += e.text; show(stream.slice(-90), 'live'); }
      break;
    case 'action':
      if (e.phase === 'start') { const a = e.action; const what = a.kind === 'type' ? `“${String(a.args.text ?? '').slice(0, 40)}”` : a.kind === 'key' ? String(a.args.combo) : a.kind === 'open_app' ? String(a.args.name) : (a.intent ?? ''); show(`${verb[a.kind] ?? a.kind} ${what}`.trim(), 'live'); }
      if (e.phase === 'denied') show('Not done — you declined', 'live', 3000);
      break;
    case 'approval_request':
      approvalId = e.id; show(`Allow: ${e.reason}?`, 'live', 600_000); appr.style.display = 'flex'; wave.style.display = 'none'; break;
    case 'approval_result': holdUntil = 0; appr.style.display = 'none'; wave.style.display = 'flex'; approvalId = null; break;
    case 'voice': {
      const v = e.ev;
      if (v.t === 'ready') { listening = true; if (label.classList.contains('clk')) clearIssue(); if (state === 'IDLE' || state === 'COMPLETED' || state === 'CANCELLED') show(''); }
      if (v.t === 'final') { if (partialTimer) clearTimeout(partialTimer); show(tail(v.text), 'live', 1200); }
      if (v.t === 'ended') listening = false;
      if (v.t === 'error') listening = false;       // the explanation arrives as 'voice_issue'
      break;
    }
    case 'voice_live':                               // coalesced by main (≤30/s)
      if (typeof e.level === 'number') level = Math.max(level, e.level);
      if (typeof e.partial === 'string' && e.partial && !approvalId) showPartial(e.partial);
      break;
    case 'voice_dispatch': {
      if (partialTimer) clearTimeout(partialTimer);
      const cmd = String(e.text ?? '').slice(0, 60);
      if (e.update) break;
      show(`${e.label ?? 'Thinking…'} · “${cmd}”`, 'live', 2500); label.title = cmd;
      setTimeout(() => { if (!['THINKING', 'EXECUTING', 'OBSERVING', 'WAITING_FOR_APPROVAL'].includes(state) && Date.now() >= holdUntil) show(''); }, 2600);
      break;
    }
    case 'voice_issue':
      listening = false; issuePane = e.pane ?? null; issueRetry = e.kind === 'died';
      show(e.text, issuePane || issueRetry ? 'err clk' : 'err', 12000); break;
    case 'mute': showMuted(e.muted); break;
    case 'session': if (!e.on) { inputMode(false); issuePane = null; issueRetry = false; holdUntil = 0; show(''); } break;
    case 'takeover': show('You have control — speak or type to continue', 'live', 4000); break;
    case 'error': show(e.message, 'err', 8000); break;
  }
});

// ---- drag from anywhere on the pill ----
// Press anywhere (text included) and move > 4 px → the pill follows the mouse until you let go; main moves the window
// from the real cursor position, so it keeps up even when the mouse runs ahead of the window. A press without moving is
// still an ordinary click (the text opens typing). Buttons and the text box stay clickable.
let press: { x: number; y: number; gx: number; gy: number; dragging: boolean; id: number } | null = null;
const pillEl = $('pill');
pillEl.addEventListener('pointerdown', e => {
  if (e.button !== 0 || (e.target as Element).closest('button, input, #appr')) return;
  press = { x: e.screenX, y: e.screenY, gx: e.clientX, gy: e.clientY, dragging: false, id: e.pointerId };   // the exact spot grabbed
  pillEl.setPointerCapture(e.pointerId);
});
pillEl.addEventListener('pointermove', e => {
  if (!press || press.dragging || Math.hypot(e.screenX - press.x, e.screenY - press.y) < 4) return;
  press.dragging = true; document.body.classList.add('dragging'); devx.pillDrag('start', press.gx, press.gy);
});
const endPress = () => {
  if (!press) return;
  const wasDrag = press.dragging; try { pillEl.releasePointerCapture(press.id); } catch { /* */ } press = null;
  if (wasDrag) {
    document.body.classList.remove('dragging'); devx.pillDrag('end');
    window.addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });   // a drag is not a click
  }
};
pillEl.addEventListener('pointerup', endPress);
pillEl.addEventListener('pointercancel', endPress);
window.addEventListener('blur', endPress);
