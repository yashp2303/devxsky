import { ActionRequest, CancellationToken, CancelledError, DevxEvent, Emitter, now, sleep } from '@visionsky/shared';
import { ApprovalBroker, AuditLog, SafetyConfig, classify, defaultSafety, wrapUntrusted } from '@visionsky/safety';
import type { ComputerController, Shot } from '@visionsky/computer-control';
import type { OverlayEngine } from '@visionsky/overlay-engine';
import { BROWSERS } from './fastpath';

export interface ToolResult { text: string; shot?: Shot; isError?: boolean }
const INPUT_KINDS = new Set(['open_url', 'click_element', 'move', 'click', 'double_click', 'right_click', 'drag', 'scroll', 'type', 'key', 'open_app']);
const BATCHABLE = new Set(['open_url', 'click_element', 'move', 'click', 'double_click', 'right_click', 'drag', 'scroll', 'type', 'key', 'open_app', 'wait', 'annotate']);

export interface ExecutorDeps {
  ctl: ComputerController; events: Emitter<DevxEvent>; approvals: ApprovalBroker;
  audit: AuditLog; overlay: OverlayEngine; cfg?: SafetyConfig;
  /** Task-level hooks supplied by the orchestrator */
  getToken: () => CancellationToken; setWaitingApproval: (on: boolean) => void; isYielded: () => boolean;
  settleMs?: number; toolTimeoutMs?: number;
  /** false = sensitive actions run without an Allow/Deny prompt (still audited). Blocked actions stay blocked. */
  askBeforeSensitive?: () => boolean;
}

/** The single choke point every model-requested action passes through: validate → approve → execute → observe. */
export class ActionExecutor {
  private count = 0;
  private lastHash = '';
  private uiAt = 0;
  constructor(private d: ExecutorDeps) {}
  resetTask() { this.count = 0; }

  async run(a: ActionRequest, observe = true): Promise<ToolResult> {
    const { events, audit, ctl } = this.d; const cfg = this.d.cfg ?? defaultSafety;
    const tok = this.d.getToken(); const t0 = now();
    const fail = (text: string, phase: 'error' | 'denied' = 'error'): ToolResult => {
      events.emit({ t: 'action', action: a, phase, error: text, at: now() });
      audit.write({ action: a.kind, args: redact(a), outcome: phase, detail: text });
      return { text, isError: true };
    };
    if (tok.cancelled) return fail(`Task was stopped (${tok.reason}). Do not continue; wait for the user.`);
    if (this.d.isYielded() && INPUT_KINDS.has(a.kind)) return fail('The user has taken control of the mouse/keyboard. Stop acting and wait for the user.');
    if (INPUT_KINDS.has(a.kind) && ++this.count > cfg.maxActionsPerTask) return fail(`Action limit (${cfg.maxActionsPerTask}) reached for this task. Ask the user whether to continue.`);

    try {
      if (a.kind === 'batch') return await this.batch(a);
      if (a.kind !== "screenshot" && a.kind !== "wait") await ctl.ensureScale();
      // --- Validate (deterministic, model-independent) ---
      const front = await ctl.front().catch(() => ({}) as { app?: string; windowTitle?: string });
      let elementLabel: string | undefined;
      if (a.kind === 'click' || a.kind === 'double_click') {
        if (now() - this.uiAt > 2500) { await ctl.readUi().catch(() => []); this.uiAt = now(); }
        elementLabel = ctl.elementAt(Number(a.args.x), Number(a.args.y))?.label;
      }
      if (a.kind === 'click_element') {
        const inApp = a.args.app ? String(a.args.app) : undefined;
        const els = await ctl.readUi(400, inApp).catch(() => []); this.uiAt = now();
        const hit = findElement(els, String(a.args.label ?? ''), a.args.role ? String(a.args.role) : undefined);
        if (!hit) return fail(`No control labelled "${a.args.label}" found in ${inApp ?? `the frontmost app (${front.app ?? '?'})`}. Use read_ui or click with coordinates.`);
        a = { ...a, args: { ...a.args, x: hit.x, y: hit.y, resolved: `${hit.role} "${hit.label}"` } };
        elementLabel = hit.label;
      }
      const decision = classify(a.kind === 'click_element' ? { ...a, kind: 'click' } : a, { app: front.app, windowTitle: front.windowTitle, elementLabel }, cfg);
      if (decision.risk === 'blocked') return fail(`Blocked by safety policy: ${decision.reason}`, 'denied');
      if (decision.risk === 'sensitive' && this.d.askBeforeSensitive && !this.d.askBeforeSensitive()) {
        audit.write({ action: a.kind, args: redact(a), outcome: 'auto-approved', reason: decision.reason, category: decision.category });
      } else if (decision.risk === 'sensitive') {
        this.d.setWaitingApproval(true);
        const ok = await this.d.approvals.request(a, decision.reason, tok);
        this.d.setWaitingApproval(false);
        audit.write({ action: a.kind, args: redact(a), outcome: ok ? 'approved' : 'rejected', reason: decision.reason, category: decision.category });
        if (!ok) return fail(`The user did NOT approve this action (${decision.reason}). Do not retry it; ask the user how to proceed.`, 'denied');
      }
      if (tok.cancelled) return fail(`Task was stopped (${tok.reason}).`);

      // --- Execute (with timeout + cancellation) ---
      events.emit({ t: 'action', action: a, phase: 'start', at: now() });
      const before = INPUT_KINDS.has(a.kind) ? this.lastHash : '';
      const res = await this.withTimeout(this.perform(a, observe), this.d.toolTimeoutMs ?? 25_000, tok);
      events.emit({ t: 'action', action: a, phase: 'done', ms: now() - t0, at: now() });
      audit.write({ action: a.kind, args: redact(a), outcome: 'ok', ms: now() - t0 });

      // --- Observe: a frame captured after this action (continuous stream → no fixed settle sleep) ---
      if (res.shot) { this.lastHash = res.shot.hash; return res; }
      if (INPUT_KINDS.has(a.kind) && observe) {
        if (this.d.settleMs) await sleep(this.d.settleMs, tok);
        let shot = await ctl.screenshot(true);
        let unchanged = shot.newFrame === false || shot.hash === before;
        if (unchanged && shot.newFrame === undefined) { await sleep(300, tok); shot = await ctl.screenshot(true); unchanged = shot.hash === before; } // legacy engine fallback
        this.lastHash = shot.hash;
        return { text: res.text + (unchanged ? ' (screen did not visibly change — the action may not have had an effect)' : ''), shot };
      }
      return res;
    } catch (e) {
      if (e instanceof CancelledError) return fail(`Task was stopped (${tok.reason}).`);
      return fail(`Action failed: ${(e as Error).message}`);
    }
  }

  private async perform(a: ActionRequest, observe = true): Promise<ToolResult> {
    const { ctl, overlay } = this.d; const g = a.args; const n = (k: string) => Number(g[k]);
    switch (a.kind) {
      case 'screenshot': { const shot = await ctl.screenshot(false); return { text: `Screenshot ${shot.width}x${shot.height}px. Coordinates for all tools are in this pixel space.`, shot }; }
      case 'read_ui': {
        const els = await ctl.readUi(Number(g.limit) || 120); this.uiAt = now();
        const body = els.map(e => `${e.role} "${e.label}" center=(${e.x},${e.y}) size=${e.w}x${e.h}`).join('\n') || '(no accessible elements found)';
        const w = wrapUntrusted(body, 'accessibility-tree'); return { text: w.text };
      }
      case 'move': await ctl.move(n('x'), n('y')); return { text: `Moved to (${n('x')},${n('y')}).` };
      case 'click': await ctl.click(n('x'), n('y')); return { text: `Clicked (${n('x')},${n('y')}).` };
      case 'click_element': await ctl.click(n('x'), n('y')); return { text: `Clicked ${g.resolved} at (${n('x')},${n('y')}).` };
      case 'double_click': await ctl.doubleClick(n('x'), n('y')); return { text: `Double-clicked (${n('x')},${n('y')}).` };
      case 'right_click': await ctl.rightClick(n('x'), n('y')); return { text: `Right-clicked (${n('x')},${n('y')}).` };
      case 'drag': await ctl.drag(n('x'), n('y'), n('x2'), n('y2')); return { text: `Dragged (${n('x')},${n('y')}) → (${n('x2')},${n('y2')}).` };
      case 'scroll': await ctl.scroll(n('dx') || 0, n('dy') || 0); return { text: `Scrolled dx=${n('dx') || 0} dy=${n('dy') || 0}.` };
      case 'type': await ctl.type(String(g.text ?? '')); return { text: `Typed ${String(g.text ?? '').length} characters.` };
      case 'key': await ctl.key(String(g.combo)); return { text: `Pressed ${g.combo}.` };
      case 'open_url': {
        const url = String(g.url);
        // A browser is already in front: navigate the CURRENT tab through the address bar (like a person would), so
        // "new tab" → "open youtube" lands in that tab and "go back" has history. Otherwise let macOS open it.
        if (/^https?:\/\//i.test(url) && !g.newTab) {
          const f = await ctl.front().catch(() => ({} as { app?: string }));
          if (f.app && BROWSERS.test(f.app)) {
            // Text goes in through Accessibility and is read back: typing a long URL fast into the omnibox drops keys and
            // lets autocomplete pick a history entry. Anything unverified falls back to opening a new tab.
            await ctl.key('cmd+l'); await sleep(70);
            const set = await ctl.setFocusedValue(url).catch(() => ({ ok: false }));
            if (set.ok) {
              await ctl.key('return');
              if (observe) await sleep(500);
              return { text: `Opened ${url} in the current ${f.app} tab.` };
            }
            await ctl.key('escape');
          }
        }
        const r = await ctl.openUrl(url); if (observe) await sleep(500);
        if (r.frontmost === false) return { text: `Opened ${g.url} but ${r.app ?? r.browser ?? 'the browser'} could not be brought to the front.`, isError: true };
        return { text: r.browser ? `Opened ${r.browser}.` : `Opened ${g.url} in ${r.app ?? 'the default browser'}.` }; }
      case 'open_app': { const r = await ctl.openApp(String(g.name)); if (observe) await sleep(350);
        if (r?.frontmost === false) return { text: `${g.name} is open but could not be brought to the front.`, isError: true }; }
        return { text: `Opened ${g.name}.` };
      case 'wait': await sleep(Math.min(5000, Number(g.ms) || 500), this.d.getToken()); return { text: 'Waited.' };
      case 'annotate': {
        const kind = String(g.shape);
        const px = (v: number) => ctl.toPoints(v, 0).x; // overlay renders in screen points
        const p = (x: number, y: number) => ctl.toPoints(x, y);
        const c = g.color ? String(g.color) : undefined; const label = g.label ? String(g.label) : undefined;
        if (kind === 'circle') { const q = p(n('x'), n('y')); overlay.add({ type: 'circle', x: q.x, y: q.y, r: px(n('r') || 30), color: c, label }); }
        else if (kind === 'box') { const q = p(n('x'), n('y')); overlay.add({ type: 'box', x: q.x, y: q.y, w: px(n('w')), h: ctl.toPoints(0, n('h')).y, color: c, label }); }
        else if (kind === 'arrow') { const q = p(n('x'), n('y')), r = p(n('x2'), n('y2')); overlay.add({ type: 'arrow', x: q.x, y: q.y, x2: r.x, y2: r.y, color: c, label }); }
        else if (kind === 'text') { const q = p(n('x'), n('y')); overlay.add({ type: 'text', x: q.x, y: q.y, text: String(g.text ?? ''), color: c }); }
        else if (kind === 'caption') overlay.add({ type: 'caption', text: String(g.text ?? '') }, 12000);
        else return { text: `Unknown annotation shape "${kind}"`, isError: true };
        return { text: `Annotation "${kind}" shown on screen.` };
      }
      case 'clear_annotations': overlay.clear(); return { text: 'Annotations cleared.' };
    }
    return { text: `Unsupported action ${a.kind}`, isError: true };
  }

  /** Several steps in ONE model round-trip; every step still goes through validate/approve; one observation at the end. */
  private async batch(a: ActionRequest): Promise<ToolResult> {
    const steps = (Array.isArray(a.args.steps) ? a.args.steps : []) as Array<Record<string, unknown>>;
    if (!steps.length || steps.length > 20) return { text: 'batch needs 1–20 steps', isError: true };
    const lines: string[] = []; let stopped = false;
    for (const [i, st] of steps.entries()) {
      const { action, intent, ...args } = st; const kind = String(action) as ActionRequest['kind'];
      if (!BATCHABLE.has(kind)) { lines.push(`step ${i + 1}: "${action}" not allowed in batch`); stopped = true; break; }
      const r = await this.run({ kind, args, intent: typeof intent === 'string' ? intent : undefined }, false);
      lines.push(`step ${i + 1} ${kind}: ${r.text}`);
      if (r.isError) { stopped = true; lines.push(`stopped at step ${i + 1}; remaining ${steps.length - i - 1} step(s) NOT executed`); break; }
    }
    const shot = await this.d.ctl.screenshot(true).catch(() => undefined);
    if (shot) this.lastHash = shot.hash;
    return { text: lines.join('\n'), shot, isError: stopped };
  }

  private withTimeout<T>(p: Promise<T>, ms: number, tok: CancellationToken): Promise<T> {
    return new Promise<T>((res, rej) => {
      const t = setTimeout(() => rej(new Error(`tool timed out after ${ms}ms`)), ms);
      tok.onCancel(() => { clearTimeout(t); rej(new CancelledError(tok.reason)); });
      p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
    });
  }
}

const CLICKABLE = ['AXButton', 'AXLink', 'AXMenuItem', 'AXMenuBarItem', 'AXCheckBox', 'AXRadioButton', 'AXTab', 'AXPopUpButton', 'AXComboBox', 'AXTextField', 'AXTextArea', 'AXCell', 'AXRow', 'AXStaticText'];
/** Best AX match for a spoken/typed label: exact > word-prefix > contains; interactive roles preferred over static text. */
export function findElement<T extends { role: string; label: string; w: number; h: number }>(els: T[], label: string, role?: string): T | undefined {
  const q = label.toLowerCase().replace(/^the /, '').trim(); if (!q) return undefined;
  const score = (e: T) => {
    const l = e.label.toLowerCase().trim(); if (!l) return 0;
    let s = l === q ? 100 : l.startsWith(q + ' ') || l.startsWith(q) ? 60 : new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(l) ? 40 : l.includes(q) ? 20 : 0;
    if (!s) return 0;
    const ri = CLICKABLE.indexOf(e.role); s += ri < 0 ? -10 : (e.role === 'AXStaticText' ? -15 : 10 - ri * 0.2);
    if (role && e.role.toLowerCase().includes(role.toLowerCase())) s += 30;
    return s;
  };
  return els.map(e => [score(e), e] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])[0]?.[1];
}

function redact(a: ActionRequest) {
  const args = { ...a.args }; if (typeof args.text === 'string' && args.text.length > 40) args.text = (args.text as string).slice(0, 40) + `…(+${(args.text as string).length - 40})`;
  return args;
}
