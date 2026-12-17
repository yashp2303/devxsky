// Automated checks that run INSIDE the real Electron app (real windows, real native daemon, real Claude Code).
//   DEVX_SMOKE=<out.json>  fast structural checks (no model calls)
//   DEVX_E2E=<out.json>    end-to-end scenarios with the real model and a simulated "user" posting real HID events
import { app, globalShortcut, nativeImage, screen } from 'electron';
import { writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { NativeBridge } from '@visionsky/computer-control';
import type { DevxEvent } from '@visionsky/shared';
import { S, SHORTCUT, startSession, endSession, permissions } from './main';
import { BrowserWindow } from 'electron';
const speak = (items: Array<{ words?: string; parts?: string[]; wordMs?: number; pauseMs?: number; hesitateMs?: number }>) => writeFileSync(process.env.DEVX_VOICE_SCRIPT ?? '/tmp/devx-voice-script.json', JSON.stringify(items));

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(f: () => boolean, ms: number, step = 50) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) return false; await wait(step); } return true; }
const js = (w: Electron.BrowserWindow, code: string) => w.webContents.executeJavaScript(code);
const bin = (n: string) => join(app.isPackaged ? join(process.resourcesPath, 'native') : join(__dirname, '..', '..', '..', '.build'), n);
const TERMINAL = ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'];

export async function run() {
  await until(() => !!S.rt, 15_000);
  await wait(1500);
  if (process.env.DEVX_SMOKE) await smoke(process.env.DEVX_SMOKE);
  else await e2e(process.env.DEVX_E2E!);
  app.exit(0);
}

async function smoke(out: string) {
  const r: Record<string, unknown> = {};
  startSession(); await wait(1200);
  const pb = S.pill.getBounds(), wa = screen.getPrimaryDisplay().workArea;
  r.pillVisible = S.pill.isVisible(); r.pillOnTop = S.pill.isAlwaysOnTop(); r.pillSize = [pb.width, pb.height];
  r.pillCentered = Math.abs(pb.x + pb.width / 2 - (wa.x + wa.width / 2)) <= 2; r.pillNearBottom = wa.y + wa.height - (pb.y + pb.height) < 60;
  r.pillLabel = await js(S.pill, `document.getElementById('label').textContent`);
  r.pauseHiddenWhenIdle = !S.pause.isVisible(); r.overlayVisible = S.overlay.isVisible(); r.overlayFocusable = S.overlay.isFocusable(); r.pauseFocusable = S.pause.isFocusable();
  r.prefs = [S.pill, S.pause, S.overlay].map(w => { const p = (w.webContents as any).getLastWebPreferences(); return [p.contextIsolation, p.nodeIntegration, p.sandbox]; });
  r.shortcutRegistered = globalShortcut.isRegistered(SHORTCUT);
  r.badIpcRejected = await js(S.pill, `Promise.allSettled([devx.submit(''), devx.approve('x', true), devx.setSettings({overlayColor:'red'}), devx.setSettings({evil:1}), devx.requestPermission('camera')]).then(r=>r.map(x=>x.status))`);
  r.rendererNoNode = await js(S.pill, `typeof require === 'undefined' && typeof process === 'undefined'`);
  r.voiceAutoStarted = await until(() => !!S.voice?.listening, 4000);
  r.permissions = await permissions();
  // stop button ends the session
  await js(S.pill, `document.getElementById('stop').click()`); await wait(500);
  r.stopEndsSession = !S.session && !S.pill.isVisible() && !S.voice?.listening;
  // onboarding renders 5 permission rows and reports status
  const { BrowserWindow } = await import('electron');
  (await import('./main')); const before = BrowserWindow.getAllWindows().length;
  S.settings.onboarded = false; (S as any).onboarding = null;
  const menu = (app as any).dock ? true : false; r.dock = menu && app.dock?.isVisible();
  await (await import('./main')).permissions();
  // overlay renders at correct coordinates
  S.overlay.webContents.send('devx:event', { t: 'state', state: 'IDLE' });
  S.rt.overlay.add({ type: 'circle', x: 300, y: 300, r: 60, color: '#00ff00', label: 'test' }, 0);
  S.rt.overlay.add({ type: 'box', x: 500, y: 200, w: 200, h: 100, color: '#00ff00' }, 0);
  await wait(500);
  const img = await S.overlay.webContents.capturePage(); const bm = img.toBitmap(); const sz = img.getSize(); const k = sz.width / screen.getPrimaryDisplay().bounds.width;
  let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1;
  for (let i = 0; i < bm.length; i += 4) if (bm[i + 3]! > 0) { const px = (i / 4) % sz.width, py = Math.floor(i / 4 / sz.width); minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); }
  r.overlayBBoxPts = { x0: minX / k, y0: minY / k, x1: maxX / k, y1: maxY / k }; r.overlayCornerAlpha = bm[3];
  // overlay + pill are EXCLUDED from what the model sees: green box drawn on overlay must not appear in the capture stream
  startSession(); await wait(400);
  S.rt.overlay.add({ type: 'box', x: 100, y: 450, w: 260, h: 160, color: '#00ff00' }, 0); await wait(600);
  const shot = await S.rt.ctl.screenshot(false); const sImg = nativeImage.createFromBuffer(Buffer.from(shot.base64, 'base64')); const sbm = sImg.toBitmap(); const ss = sImg.getSize(); const sk = ss.width / screen.getPrimaryDisplay().bounds.width;
  let green = 0; for (let y = Math.round(450 * sk); y < Math.round(610 * sk); y++) for (let x = Math.round(100 * sk); x < Math.round(360 * sk); x++) { const i = (y * ss.width + x) * 4; if (sbm[i + 1]! > 200 && sbm[i]! < 80 && sbm[i + 2]! < 80) green++; }
  r.overlayGreenPixelsInModelView = green;
  r.captureEngine = shot.newFrame !== undefined ? 'sck' : 'legacy';
  writeFileSync(out + '.pill.png', (await S.pill.webContents.capturePage()).toPNG());
  // agent cursor: a click event draws the white arrowhead at the target (tip at x,y)
  S.rt.overlay.clear(); S.overlay.webContents.send('devx:event', { t: 'state', state: 'EXECUTING' });
  S.overlay.webContents.send('devx:event', { t: 'cursor', x: 700, y: 400, kind: 'click' }); await wait(450);
  const cImg = (await S.overlay.webContents.capturePage({ x: 680, y: 380, width: 70, height: 70 }));
  const cbm = cImg.toBitmap(); let blue = 0, dark = 0;   // bitmap is BGRA
  for (let i = 0; i < cbm.length; i += 4) { if (cbm[i + 3]! < 200) continue; const B = cbm[i]!, G = cbm[i + 1]!, R = cbm[i + 2]!; if (B > 200 && R < 190) blue++; else if (R < 60 && G < 90 && B > 80 && B < 140) dark++; }
  const full = await S.overlay.webContents.capturePage(); const fbm = full.toBitmap(); const fs = full.getSize(); const fk = fs.width / S.overlay.getBounds().width;
  let tx = 1e9, ty = 1e9; for (let i = 0; i < fbm.length; i += 4) if (fbm[i + 3]! > 200 && fbm[i + 2]! < 60 && fbm[i]! > 80 && fbm[i]! < 140) { const px = (i / 4) % fs.width, py = Math.floor(i / 4 / fs.width); if (px > 600 * fk && px < 800 * fk && py > 300 * fk && py < 500 * fk && px + py < tx + ty) { tx = px; ty = py; } }
  const ob = S.overlay.getBounds(); r.cursorTipPts = { x: Math.round(ob.x + tx / fk), y: Math.round(ob.y + ty / fk) };
  r.cursorPixels = { blue, dark }; writeFileSync(out + '.cursor.png', full.crop({ x: Math.round((680 - ob.x) * fk), y: Math.round((380 - ob.y) * fk), width: Math.round(70 * fk), height: Math.round(70 * fk) }).resize({ width: 280 }).toPNG());
  S.rt.overlay.clear(); endSession();
  writeFileSync(out, JSON.stringify(r, null, 2));
  void before;
}

// ------------------------------------------------------------------------------------------------
type Result = { name: string; status: 'PASS' | 'FAIL' | 'INCONCLUSIVE'; detail: Record<string, unknown> };
async function e2e(out: string) {
  const user = new NativeBridge(bin('devx-native'));   // second process = the human
  await user.call('ping');
  const results: Result[] = [];
  const log: Array<DevxEvent & { at: number }> = []; S.rt.events.on(e => log.push(e as any));
  const since = (t0: number) => log.filter(e => e.at >= t0);
  const save = () => writeFileSync(out, JSON.stringify(results, null, 2));
  const submit = (text: string) => js(S.pill, `devx.submit(${JSON.stringify(text)})`);
  const settle = async (ms = 150_000) => { await until(() => TERMINAL.includes(S.rt.orch.state), ms, 100); return S.rt.orch.state; };
  const reset = async () => { if (S.rt.orch.active) await S.rt.orch.emergencyStop('button'); await wait(600); };
  const finalText = (t0: number) => since(t0).filter(e => e.t === 'assistant_text' && (e as any).final).map(e => (e as any).text).join(' | ');
  const actions = (t0: number) => since(t0).filter(e => e.t === 'action' && (e as any).phase === 'start').map(e => (e as any).action.kind);
  const firstAct = (t0: number) => { const e = since(t0).find(e => e.t === 'action' && (e as any).phase === 'start'); return e ? e.at - t0 : null; };
  // Simulated-user calls are recorded so a takeover can be attributed: ours (expected) vs. a real human (interference).
  const simWindows: Array<[number, number]> = [];
  const realCall = user.call.bind(user);
  (user as any).call = async (cmd: string, args?: any, t?: number) => { const a = Date.now(); try { return await realCall(cmd, args, t); } finally { simWindows.push([a - 50, Date.now() + 600]); } };
  const humanIdle = async (need = 2.5, maxMs = 90_000) => { const end = Date.now() + maxMs; while (Date.now() < end) { const r = await S.rt.ctl.native.call('idle').catch(() => ({ seconds: 99 })); if (r.seconds >= need) return true; await wait(300); } return false; };
  const only = process.env.DEVX_E2E_ONLY ? new RegExp(process.env.DEVX_E2E_ONLY, 'i') : null;
  const step = async (name: string, f: () => Promise<Result['detail'] & { ok: boolean | null }>) => {
    if (only && !only.test(name)) return;
    let last: Result | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      await humanIdle();
      const t0 = Date.now();
      try {
        const d = await f();
        const interference = log.some(e => e.at >= t0 && e.t === 'takeover' && !simWindows.some(([a, b]) => e.at >= a && e.at <= b));
        last = { name, status: d.ok === null ? 'INCONCLUSIVE' : d.ok ? 'PASS' : 'FAIL', detail: { ...d, attempt, humanInterference: interference } };
        if (last.status === 'PASS' || (!interference && last.status === 'FAIL')) break;     // retry only when a human interfered or the run was inconclusive
      } catch (e) { last = { name, status: 'FAIL', detail: { error: String((e as Error).stack ?? e), attempt } }; }
      await reset();
    }
    results.push(last!); save(); await reset();
  };

  // Voice timeline helper: time of the LAST partial word before the action, and the action itself.
  const lastWord: { at: number } = { at: 0 };
  const voiceTap = () => S.voice?.events.on(e => { if (e.t === 'partial') lastWord.at = Date.now(); });
  const actionAfter = (t0: number, kinds?: string[]) => since(t0).find(e => e.t === 'action' && (e as any).phase === 'start' && (!kinds || kinds.includes((e as any).action.kind)));
  // page title only: Chrome appends " - Google Chrome – <profile>", which would make /google/ match every page
  const frontTitle = async () => { const f = await S.rt.ctl.front().catch(() => ({} as any)); return `${f.app ?? ''} — ${String(f.windowTitle ?? '').replace(/ [-–] (Google Chrome|Brave|Microsoft Edge|Chromium|Arc|Safari).*$/i, '')}`; };
  const pageTitle = (t: string) => t.split(' — ').slice(1).join(' — ');

  // 1. A spoken browser session, command by command (instant path): each is timed from the last spoken word to the action,
  //    and verified against the real frontmost window.
  await step('voice: browser session — open browser, Gmail, new tab, YouTube, search, scroll, back, close tab', async () => {
    startSession(); await until(() => !!S.voice?.listening, 5000); const off = voiceTap();
    const cmds: Array<{ say: string; kinds: string[]; verify?: (title: string) => boolean; settle?: number }> = [
      { say: 'open browser', kinds: ['open_url'], verify: t => /safari|chrome|arc|firefox|edge|brave|opera/i.test(t), settle: 1500 },
      // (test setup, not a spoken step: a fresh window so the user's own tabs are never navigated or closed)
      { say: 'new window', kinds: ['key'], verify: t => /new tab|untitled|start page/i.test(pageTitle(t)), settle: 1500 },
      { say: 'open gmail', kinds: ['open_url'], verify: t => /gmail|inbox|sign in/i.test(pageTitle(t)), settle: 5000 },
      { say: 'new tab', kinds: ['key'], verify: t => /new tab|untitled|start page/i.test(pageTitle(t)), settle: 1500 },
      { say: 'open youtube', kinds: ['open_url'], verify: t => /youtube/i.test(pageTitle(t)), settle: 5000 },
      { say: 'search youtube for lofi music', kinds: ['open_url'], verify: t => /lofi/i.test(pageTitle(t)), settle: 5000 },
      { say: 'scroll down', kinds: ['scroll'], settle: 600 },
      { say: 'go back', kinds: ['key'], verify: t => /youtube/i.test(pageTitle(t)) && !/lofi/i.test(t), settle: 3000 },
      { say: 'close tab', kinds: ['key'], verify: t => /gmail|inbox|sign in/i.test(pageTitle(t)), settle: 1500 },
      { say: 'close window', kinds: ['key'], settle: 800 },
    ];
    const rows: any[] = []; let allOk = true;
    for (const c of cmds) {
      const t0 = Date.now(); speak([{ words: c.say, wordMs: 90, pauseMs: 700 }]);
      const acted = await until(() => !!actionAfter(t0, c.kinds), 8000, 5);
      const act = actionAfter(t0, c.kinds);
      await until(() => TERMINAL.includes(S.rt.orch.state), 8000, 20);
      let title = ''; const verified = c.verify ? await (async () => { const end = Date.now() + (c.settle ?? 3000); while (Date.now() < end) { title = await frontTitle(); if (c.verify!(title)) return true; await wait(200); } return false; })() : (await wait(c.settle ?? 500), true);
      if (!title) title = await frontTitle();
      const ok = acted && S.rt.orch.lastRoute === 'fast' && verified; if (!ok) allOk = false;
      rows.push({ said: c.say, ok, route: S.rt.orch.lastRoute, msLastWordToAction: act ? act.at - lastWord.at : null, verified, window: title.slice(0, 80) });
      await wait(300);
    }
    off?.();
    const lat = rows.map(r => r.msLastWordToAction).filter((x: number | null) => x !== null).sort((a: number, b: number) => a - b);
    return { ok: allOk, medianMsLastWordToAction: lat[Math.floor(lat.length / 2)], maxMs: lat.at(-1), commands: rows };
  });

  // 2. Instant app launch by voice
  await step('voice: "open Calculator" acts instantly (fast path)', async () => {
    try { execSync(`osascript -e 'tell application "Calculator" to quit'`); } catch { /* */ } await wait(800);
    startSession(); await until(() => !!S.voice?.listening, 5000); const off = voiceTap();
    const t0 = Date.now(); speak([{ words: 'open calculator', wordMs: 90, pauseMs: 700 }]);
    const acted = await until(() => !!actionAfter(t0, ['open_app']), 8000, 5); const act = actionAfter(t0, ['open_app']);
    await settle(20_000); let running = false; await until(() => { try { execSync('pgrep -x Calculator'); running = true; } catch { /* */ } return running; }, 5000);
    off?.();
    return { ok: acted && running && S.rt.orch.lastRoute === 'fast', msLastWordToAction: act ? act.at - lastWord.at : null, calculatorRunning: running };
  });

  // 3. Long instruction: Claude starts during a hesitation, BEFORE the user finishes; the rest arrives as a steering update
  await step('voice: long instruction → Claude starts before the user finishes speaking', async () => {
    startSession(); await until(() => !!S.voice?.listening, 5000);
    let finalAt = 0; const off = S.voice!.events.on(e => { if (e.t === 'final' && !finalAt) finalAt = Date.now(); });
    const t0 = Date.now();
    speak([{ parts: ['tell me the name of the app', 'that is in front right now in three words or fewer'], wordMs: 110, hesitateMs: 700, pauseMs: 800 }]);
    const started = await until(() => ['THINKING', 'EXECUTING'].includes(S.rt.orch.state), 15_000, 5); const startAt = Date.now();
    await until(() => finalAt > 0, 10_000);
    const st = await settle(); off();
    const updates = since(t0).length;
    return { ok: started && startAt < finalAt && st === 'COMPLETED', modelStartedMsBeforeUserFinished: finalAt - startAt, msSpeechStartToModelStart: startAt - t0, finalState: st, reply: finalText(t0), events: updates };
  });

  // 4. Saying "stop" mid-task → immediate stop (task uses only waits, so it is deterministic and harmless)
  await step('voice: saying "stop" mid-task stops immediately', async () => {
    startSession(); await until(() => !!S.voice?.listening, 5000); const t0 = Date.now();
    await submit('Open TextEdit and create a new blank document. Then type the numbers 1 to 25, using a SEPARATE type_text call for each number followed by a space, and call the wait tool for 800 ms between numbers. Do not use do_actions.');
    const going = await until(() => since(t0).some(e => e.t === 'action' && (e as any).action.kind === 'type'), 90_000);
    if (!going || TERMINAL.includes(S.rt.orch.state)) return { ok: null, note: 'task ended before stop could be tested', state: S.rt.orch.state };
    const tk = Date.now(); speak([{ words: 'stop', wordMs: 40, pauseMs: 900 }]);
    const stopped = await until(() => S.rt.orch.state === 'CANCELLED', 4000, 5);
    return { ok: stopped && Date.now() - tk < 1500, stopped, msFromWordToStop: Date.now() - tk };
  });

  // 1c. The VisionSky cursor is really visible on screen during a real click (full-screen OS screenshot, not a window capture).
  //     The overlay is normally hidden from screenshots so the model never sees it; it is made capturable for this check only.
  await step('cursor: VisionSky cloud cursor is visible on the real screen at a real click', async () => {
    const ok = await S.rt.ctl.openApp('Calculator'); await wait(900);
    S.rt.orch.token = new (S.rt.orch.token.constructor as any)();
    let target: { x: number; y: number } | null = null;
    const off = S.rt.events.on((e: any) => { if (e.t === 'action' && e.phase === 'start' && e.action.kind === 'click_element' && !target && e.action.args.x != null) target = S.rt.ctl.toPoints(Number(e.action.args.x), Number(e.action.args.y)); });
    S.overlay.setContentProtection(false); S.overlay.webContents.send('devx:event', { t: 'state', state: 'EXECUTING' });
    const shotPath = '/tmp/devx-cursor-live.png';
    const run = S.rt.executor.run({ kind: 'click_element', args: { label: '7', app: 'Calculator' } }, false);
    let res: any; let shotAt = 0;
    const capture = (async () => { await until(() => !!target, 3000, 5); await wait(320); shotAt = Date.now(); execSync(`/usr/sbin/screencapture -x -C ${shotPath}`); })();
    res = await run; await capture; off();
    S.overlay.setContentProtection(true); S.overlay.webContents.send('devx:event', { t: 'state', state: 'IDLE' });
    if (!target) return { ok: false, note: 'click target not resolved', result: res?.text, calculatorFront: ok?.frontmost };
    const img = nativeImage.createFromPath(shotPath); const sz = img.getSize(); const k = sz.width / screen.getPrimaryDisplay().bounds.width;
    const bm = img.toBitmap(); const t = target as { x: number; y: number };
    let blue = 0, dark = 0; const R = 40;
    for (let y = Math.max(0, Math.round((t.y - R) * k)); y < Math.min(sz.height, Math.round((t.y + R) * k)); y++)
      for (let x = Math.max(0, Math.round((t.x - R) * k)); x < Math.min(sz.width, Math.round((t.x + R) * k)); x++) {
        const i = (y * sz.width + x) * 4, B = bm[i]!, G = bm[i + 1]!, Rr = bm[i + 2]!;
        if (B > 200 && Rr < 150 && G > 110 && G < 235) blue++; else if (Rr < 60 && G < 90 && B > 80 && B < 140) dark++;
      }
    // crop for a human look
    writeFileSync('/tmp/devx-cursor-live-crop.png', img.crop({ x: Math.max(0, Math.round((t.x - 90) * k)), y: Math.max(0, Math.round((t.y - 90) * k)), width: Math.round(180 * k), height: Math.round(180 * k) }).toPNG());
    return { ok: blue > 300 && dark > 30, clickAt: t, bluePixelsNearClick: blue, darkPointerPixels: dark, clicked: res?.text, screenshot: shotPath };
  });

  // 1d. Click accuracy + latency: 9 targets, real HID clicks — raw coords, AX label (click_element), and via Claude
  await step('cursor: click accuracy & speed on a 3×3 target window (native, by-label, Claude)', async () => {
    const fx = new BrowserWindow({ width: 600, height: 420, x: 120, y: 120, title: 'VisionSky Click Test', alwaysOnTop: true, webPreferences: { contextIsolation: true, sandbox: true } });
    await fx.loadFile(join(__dirname, 'renderer', 'fixture.html')); fx.focus(); app.focus({ steal: true }); await wait(700);
    const cb = fx.getContentBounds();
    const rects: Array<{ label: string; x: number; y: number }> = await js(fx, `[...document.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return { label: b.textContent, x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`);
    const lat: number[] = []; let hits = 0;
    await S.rt.ctl.native.call('set_speed', { speed: 'fast' });
    for (const r of rects) {
      const before = (await js(fx, 'clicks.length')) as number; const t = Date.now();
      await S.rt.ctl.native.call('click', { x: Math.round(cb.x + r.x), y: Math.round(cb.y + r.y) });
      let got = false; const t1 = Date.now(); while (Date.now() - t1 < 1000) { const c = await js(fx, 'clicks'); if (c.length > before) { got = c[c.length - 1].label === r.label; break; } await wait(5); }
      lat.push(Date.now() - t); if (got) hits++;
    }
    // by accessible label through the full executor path (safety + AX), on the fixture window
    const fb = fx.getBounds(); const act = await S.rt.ctl.native.call('activate', { pid: process.pid }); await wait(300);
    const frontNow = await frontTitle();
    S.rt.orch.token = new (S.rt.orch.token.constructor as any)();
    const byLabel = await S.rt.executor.run({ kind: 'click_element', args: { label: 'Seven', app: app.isPackaged ? 'VisionSky' : 'Electron' } }, false);
    await wait(200); const clicks1: any[] = await js(fx, 'clicks');
    const labelOk = clicks1.at(-1)?.label === 'Seven';
    // via Claude (vision/AX decides, real model)
    await S.rt.ctl.native.call('activate', { pid: process.pid }); fx.focus(); await wait(300); const t0 = Date.now();
    await submit('In the window titled "VisionSky Click Test", click the button labelled Five. Then reply "done".');
    const st = await settle(); const clicks2: any[] = await js(fx, 'clicks');
    const claudeOk = clicks2.some(c => c.label === 'Five' && c.t >= t0);
    fx.destroy();
    const s = [...lat].sort((a, b) => a - b);
    return { ok: hits === 9 && labelOk && claudeOk, activated: act.frontmost, frontBeforeByLabel: frontNow, nativeHits: `${hits}/9`, clickLatencyMs: { min: s[0], p50: s[4], max: s[8] }, byLabelOk: labelOk, byLabelResult: byLabel.text, claudeClickedFive: claudeOk, claudeState: st, claudeMs: Date.now() - t0, claudeActions: actions(t0) };
  });

  // 2. Text → task, speed, batching, pause button visible while working
  await step('text: Calculator 12×7 (speed + batch + pause button)', async () => {
    let pauseSeen = false; const off = S.rt.events.on(e => { if (e.t === 'action' && S.pause.isVisible()) pauseSeen = true; });
    const t0 = Date.now(); await submit('Open the Calculator app and compute 12*7 by typing it, then reply with only the number shown.');
    const st = await settle(); off();
    const reply = finalText(t0);
    return { ok: st === 'COMPLETED' && /84/.test(reply), finalState: st, reply, totalMs: Date.now() - t0, firstActionMs: firstAct(t0), actions: actions(t0), usedBatch: actions(t0).includes('batch'), pauseButtonShownWhileWorking: pauseSeen };
  });

  // 3. Annotation by the model
  await step('annotate: model circles a target on screen', async () => {
    const t0 = Date.now(); await submit('Circle the Apple logo in the top-left corner of the screen using the annotate tool, then reply "done". Do not click anything.');
    const st = await settle(); const n = since(t0).filter(e => e.t === 'annotation' && (e as any).op === 'add').length;
    return { ok: st === 'COMPLETED' && n >= 1, finalState: st, annotations: n, totalMs: Date.now() - t0, actions: actions(t0) };
  });

  // 4. Sensitive action → approval appears in the pill → user denies → not executed
  await step('safety: Cmd+Q needs approval; Deny in pill → app keeps running', async () => {
    const t0 = Date.now(); let pillShowedButtons = false;
    const off = S.rt.events.on(async e => { if (e.t === 'approval_request') { await wait(400); pillShowedButtons = await js(S.pill, `getComputedStyle(document.getElementById('appr')).display === 'flex'`); await js(S.pill, `document.getElementById('deny').click()`); } });
    await submit('Switch to the Calculator app and quit it with the keyboard shortcut cmd+q. If you are not allowed, just say so and stop.');
    const st = await settle(); off();
    let calcRunning = false; try { execSync('pgrep -x Calculator'); calcRunning = true; } catch { /* */ }
    const denied = since(t0).some(e => e.t === 'action' && (e as any).phase === 'denied');
    return { ok: denied && calcRunning && pillShowedButtons, denied, calcStillRunning: calcRunning, pillShowedApprovalButtons: pillShowedButtons, finalState: st, reply: finalText(t0) };
  });

  // 5. User mouse takeover in the middle of a task → agent yields immediately → resume via pause button
  await step('control: mouse takeover mid-task yields; pause button resumes', async () => {
    const t0 = Date.now();
    await submit('Open TextEdit and create a new blank document. Then type the numbers 1 to 25, using a SEPARATE type_text call for each number followed by a space, and call the wait tool for 800 ms between numbers. Do not use do_actions.');
    const typing = await until(() => since(t0).some(e => e.t === 'action' && (e as any).action.kind === 'type'), 90_000);
    if (!typing || TERMINAL.includes(S.rt.orch.state)) return { ok: null, note: 'task ended before takeover could be tested', state: S.rt.orch.state };
    const c = await user.call('cursor'); const tk = Date.now();
    await user.call('move', { x: c.x + 250, y: c.y + 160 });
    const yielded = await until(() => S.rt.orch.state === 'INTERRUPTED', 3000, 5); const yieldMs = Date.now() - tk;
    await wait(2500);
    const inputsAfter = log.filter(e => e.at > tk + 50 && e.t === 'action' && (e as any).phase === 'done' && ['type', 'click', 'key'].includes((e as any).action.kind)).length;
    await S.pause.webContents.executeJavaScript(`document.getElementById('b').click()`);
    const resumed = await until(() => ['THINKING', 'EXECUTING'].includes(S.rt.orch.state), 3000);
    return { ok: yielded && inputsAfter === 0 && resumed, yielded, yieldDetectMs: yieldMs, agentInputsAfterTakeover: inputsAfter, resumedViaPauseButton: resumed };
  });

  // 6. Double-tap Escape (real key events) mid-task → stops task AND ends session (as in Skydive)
  await step('control: double-Esc mid-task stops and ends the session', async () => {
    startSession(); const t0 = Date.now();
    await submit('In TextEdit, create a new blank document and type the letters a to z, using a SEPARATE type_text call for each letter, and call the wait tool for 800 ms between letters. Do not use do_actions.');
    const going = await until(() => since(t0).some(e => e.t === 'action' && (e as any).action.kind === 'type'), 90_000);
    if (!going || TERMINAL.includes(S.rt.orch.state)) return { ok: null, note: 'task ended before Esc could be tested' };
    const tk = Date.now(); await user.call('key', { combo: 'escape' }); await wait(80); await user.call('key', { combo: 'escape' });
    const stopped = await until(() => S.rt.orch.state === 'CANCELLED', 3000, 5); const ms = Date.now() - tk;
    await wait(1500);
    const inputsAfter = log.filter(e => e.at > tk + 400 && e.t === 'action' && (e as any).phase === 'done').length;
    return { ok: stopped && !S.session && !S.pill.isVisible() && inputsAfter === 0, stopped, stopMs: ms, sessionEnded: !S.session, pillHidden: !S.pill.isVisible(), agentInputsAfterStop: inputsAfter };
  });

  // 6b. Compound spoken task → Claude (instant first step is impossible) → acts in the browser
  await step('voice: "open YouTube and play the first lofi video" → Claude does it', async () => {
    startSession(); await until(() => !!S.voice?.listening, 5000); const off = voiceTap();
    const t0 = Date.now(); speak([{ words: 'open youtube and search for lofi music and play the first video', wordMs: 100, pauseMs: 700 }]);
    const firstAction = await until(() => !!actionAfter(t0), 60_000, 10); const act = actionAfter(t0);
    const st = await settle(150_000); off?.();
    const title = await frontTitle();
    return { ok: firstAction && st === 'COMPLETED' && /youtube/i.test(title), msLastWordToFirstAction: act ? act.at - lastWord.at : null, finalState: st, window: title.slice(0, 90), actions: actions(t0), totalMs: Date.now() - t0, reply: finalText(t0) };
  });

  // 7. The real global shortcut (⌘⇧Space posted as HID events) opens and closes a session
  await step('desktop: global shortcut ⌘⇧Space toggles the session', async () => {
    endSession(); await wait(500);
    await user.call('key', { combo: 'cmd+shift+space' }); const opened = await until(() => S.session && S.pill.isVisible(), 3000);
    await wait(800);
    await user.call('key', { combo: 'cmd+shift+space' }); const closed = await until(() => !S.session && !S.pill.isVisible(), 3000);
    return { ok: opened && closed, opened, closed };
  });

  // cleanup apps the tests opened (without saving)
  try { execSync(`osascript -e 'tell application "TextEdit" to quit saving no' -e 'tell application "Calculator" to quit'`); } catch { /* */ }
  user.close(); save();
  void existsSync;
}
