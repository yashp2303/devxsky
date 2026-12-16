import { app, BrowserWindow, globalShortcut, ipcMain, screen, Menu, nativeImage, shell } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { DevxEvent } from '@devxdie/shared';
import { createRuntime, type Runtime } from '@devxdie/mcp-server';
import { SYSTEM_PROMPT } from '@devxdie/agent-orchestrator';
import { VoiceEngine, Speaker, nativeVoiceSpawner, UtteranceRouter, type Spawner } from '@devxdie/audio-engine';
import { matchFastPath, isStopCommand } from '@devxdie/agent-orchestrator';
import { PANE_URLS, PillFeed, DispatchGuard, classifyVoiceError, restartDelay, isPermissionIssue, routeLabel, type VoiceIssue } from './voice-ui';
import { isMuteCommand } from './voice-ui';
import { Schemas, DEFAULT_SETTINGS, EFFORT, type Settings, type PermStatus } from './shared/ipc';

// Finder-launched apps get a minimal PATH; Claude Code usually lives in one of these.
process.env.PATH = ['/opt/homebrew/bin', '/usr/local/bin', join(process.env.HOME ?? '', '.local/bin'), join(process.env.HOME ?? '', '.claude/local'), process.env.PATH].filter(Boolean).join(':');

export const SHORTCUT = 'CommandOrControl+Shift+Space';
const PILL_W = 420, PILL_H = 64, PAUSE = 40;
const resDir = app.isPackaged ? process.resourcesPath : join(__dirname, '..', '..', '..');
const bin = (n: string) => join(app.isPackaged ? join(process.resourcesPath, 'native') : join(resDir, '.build'), n);
const settingsFile = () => join(app.getPath('userData'), 'settings.json');
const page = (n: string) => join(__dirname, 'renderer', `${n}.html`);
const secure = { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } as const;

export const S = {
  pill: null as unknown as BrowserWindow, pause: null as unknown as BrowserWindow, overlay: null as unknown as BrowserWindow,
  onboarding: null as BrowserWindow | null, settingsWin: null as BrowserWindow | null,
  rt: null as unknown as Runtime, settings: { ...DEFAULT_SETTINGS } as Settings,
  speaker: new Speaker(), voice: null as VoiceEngine | null, muted: false, session: false, inputMode: false,
};

export function broadcast(e: unknown) {
  for (const w of [S.pill, S.pause, S.overlay, S.onboarding, S.settingsWin]) if (w && !w.isDestroyed()) w.webContents.send('devx:event', e);
}

// ---------------- windows ----------------
function pillBounds() { const wa = screen.getPrimaryDisplay().workArea; return { x: Math.round(wa.x + (wa.width - PILL_W) / 2), y: wa.y + wa.height - PILL_H - 28, width: PILL_W, height: PILL_H }; }
function createPill() {
  S.pill = new BrowserWindow({ ...pillBounds(), frame: false, transparent: true, hasShadow: false, resizable: false, movable: true, alwaysOnTop: true,
    skipTaskbar: true, show: false, fullscreenable: false, webPreferences: secure });
  S.pill.setAlwaysOnTop(true, 'floating'); S.pill.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  S.pill.setContentProtection(true);            // never captured into the model's view
  S.pill.loadFile(page('pill'));
}
function createPause() {
  S.pause = new BrowserWindow({ width: PAUSE, height: PAUSE, frame: false, transparent: true, hasShadow: false, resizable: false, focusable: false,
    alwaysOnTop: true, skipTaskbar: true, show: false, webPreferences: secure });
  S.pause.setAlwaysOnTop(true, 'screen-saver'); S.pause.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); S.pause.setContentProtection(true);
  S.pause.loadFile(page('pause'));
}
function createOverlay() {
  const d = screen.getPrimaryDisplay();
  S.overlay = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, hasShadow: false, focusable: false, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, show: false, enableLargerThanScreen: true, webPreferences: secure });
  S.overlay.setAlwaysOnTop(true, 'screen-saver'); S.overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  S.overlay.setIgnoreMouseEvents(true);         // fully click-through
  S.overlay.setContentProtection(true);         // excluded from capture (also excluded by the SCK filter)
  S.overlay.loadFile(page('overlay')); S.overlay.once('ready-to-show', () => S.overlay.showInactive());
}
function openOnboarding() {
  if (S.onboarding && !S.onboarding.isDestroyed()) { S.onboarding.show(); return; }
  S.onboarding = new BrowserWindow({ width: 560, height: 640, titleBarStyle: 'hiddenInset', resizable: false, show: false, backgroundColor: '#0b0b0d', webPreferences: secure });
  S.onboarding.loadFile(page('onboarding')); S.onboarding.once('ready-to-show', () => S.onboarding?.show());
}
function openSettings() {
  if (S.settingsWin && !S.settingsWin.isDestroyed()) { S.settingsWin.show(); return; }
  S.settingsWin = new BrowserWindow({ width: 440, height: 520, titleBarStyle: 'hiddenInset', resizable: false, show: false, backgroundColor: '#0b0b0d', webPreferences: secure });
  S.settingsWin.loadFile(page('settings')); S.settingsWin.once('ready-to-show', () => S.settingsWin?.show());
}

// ---------------- settings / permissions ----------------
function loadSettings() { try { S.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) }; } catch { S.settings = { ...DEFAULT_SETTINGS }; }
  if (S.settings.silenceSec === 0.7) S.settings.silenceSec = 1.0; }   // old default cut sentences at natural pauses
function saveSettings() { writeFileSync(settingsFile(), JSON.stringify(S.settings), { mode: 0o600 }); }
function applySettings() { S.speaker.enabled = S.settings.speakReplies; void S.rt?.ctl.native.call('set_speed', { speed: S.settings.cursorSpeed }).catch(() => {}); if (S.rt) (S.rt.approvals as unknown as { timeoutMs: number }).timeoutMs = S.settings.approvalTimeoutSec * 1000; }

const runJson = (cmd: string, args: string[]) => new Promise<any>(res => execFile(cmd, args, { timeout: 150_000 }, (_e, out) => { try { res(JSON.parse(String(out).trim().split('\n').pop() ?? '{}')); } catch { res({}); } }));
let claudeVersion: string | null | undefined;
export async function permissions(): Promise<PermStatus> {
  const [n, v] = await Promise.all([S.rt?.ctl.permissions().catch(() => ({ accessibility: false, screenRecording: false })) ?? { accessibility: false, screenRecording: false }, runJson(bin('devx-voice'), ['auth'])]);
  if (claudeVersion === undefined) claudeVersion = await new Promise<string | null>(res => execFile('claude', ['--version'], { timeout: 10_000 }, (e, out) => res(e ? null : String(out).trim())));
  return { screen: n.screenRecording, accessibility: n.accessibility, microphone: v.mic ?? 'unknown', speech: v.speech ?? 'unknown', claude: claudeVersion };
}
const PANES: Record<string, string> = {
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  speech: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
};
async function requestPermission(kind: keyof typeof PANES): Promise<PermStatus> {
  const before = await permissions();
  if (kind === 'screen' || kind === 'accessibility') {
    await S.rt.ctl.requestPermissions().catch(() => null);           // shows the system prompt the first time
    const after = await permissions();
    if (!(kind === 'screen' ? after.screen : after.accessibility)) void shell.openExternal(PANES[kind]!);   // already denied → open the exact pane
    return after;
  }
  const st = kind === 'microphone' ? before.microphone : before.speech;
  if (st === 'notDetermined') await runJson(bin('devx-voice'), ['request']);   // shows both prompts
  else if (st !== 'authorized') void shell.openExternal(PANES[kind]!);
  return permissions();
}

// ---------------- runtime ----------------
async function startRuntime() {
  // "default" model follows the speed setting: Fastest → Haiku (measured ~0.9 s to first token warm vs ~1.7 s Sonnet),
  // Balanced → Sonnet, Careful → the user's Claude Code default.
  S.rt = await createRuntime({ nativeBin: bin('devx-native'), model: modelFor(),
    effort: EFFORT[S.settings.speed], approvalTimeoutMs: S.settings.approvalTimeoutSec * 1000, askBeforeSensitive: () => S.settings.askBeforeSensitive });
  // Fn + Option (watched by the native daemon; Electron shortcuts cannot use Fn or modifier-only combos) opens/closes the session.
  S.rt.ctl.native.events.on(e => { if (e.event === 'hotkey') { console.log(`[hotkey] fn+option → ${S.session ? 'close' : 'open'} session`); toggleSession(); } });
  S.rt.events.on((e: DevxEvent) => {
    broadcast(e);
    if (process.env.DEVX_LOG && (e.t === 'action' || e.t === 'state' || e.t === 'error')) console.log(`[event] ${JSON.stringify(e).slice(0, 200)}`);
    if (e.t === 'assistant_text' && e.final) S.speaker.speak(e.text);
    if (e.t === 'estop') { S.speaker.stop(); endSession(); }                 // Stop / double-Esc / shortcut end the session (as in Skydive)
    if (e.t === 'takeover') S.speaker.stop();
    if (e.t === 'state') syncPause(e.state);
    if (e.t === 'action' && e.phase === 'start' && ['click', 'click_element', 'double_click', 'right_click', 'move', 'drag'].includes(e.action.kind)) {
      const p = S.rt.ctl.toPoints(Number(e.action.args.x), Number(e.action.args.y)); if (!Number.isFinite(p.x)) return;
      broadcast({ t: 'cursor', x: p.x, y: p.y, kind: e.action.kind, at: Date.now() }); movePauseNear(p.x, p.y);
    }
    if (e.t === 'approval_request') { S.pill.showInactive(); }
  });
  void S.rt.ctl.screenshot().catch(() => null);                               // pre-warm the capture stream (~0.9 s once)
}
function modelFor(): string | undefined {
  if (S.settings.model !== 'default') return S.settings.model;
  return { fastest: 'claude-haiku-5-5', balanced: 'claude-sonnet-5-5', careful: undefined }[S.settings.speed];
}
async function reconnectProvider() {
  await S.rt.provider.disconnect();
  await S.rt.provider.connect({ toolHostUrl: S.rt.host.url, toolHostToken: S.rt.host.token, systemPrompt: SYSTEM_PROMPT,
    model: modelFor(), effort: EFFORT[S.settings.speed] });
}

// ---------------- pause button follows the agent ----------------
function movePauseNear(x: number, y: number) {
  const b = screen.getPrimaryDisplay().bounds;
  const px = Math.min(b.x + b.width - PAUSE - 4, Math.max(b.x + 4, Math.round(x + 26))), py = Math.min(b.y + b.height - PAUSE - 4, Math.max(b.y + 4, Math.round(y + 26)));
  if (!S.pause.isDestroyed()) S.pause.setBounds({ x: px, y: py, width: PAUSE, height: PAUSE });
}
function syncPause(state: string) {
  const show = ['THINKING', 'OBSERVING', 'EXECUTING', 'WAITING_FOR_APPROVAL', 'PAUSED', 'INTERRUPTED'].includes(state);
  if (show && !S.pause.isVisible()) {
    const c = screen.getCursorScreenPoint(); if (S.pause.getBounds().x === 0 || state === 'THINKING') movePauseNear(c.x, c.y);
    S.pause.showInactive();
  } else if (!show && S.pause.isVisible()) S.pause.hide();
}

// ---------------- voice ----------------
let appNames: string[] | null = null;
function installedApps(): string[] {
  if (appNames) return appNames;
  const dirs = ['/Applications', '/System/Applications', '/System/Applications/Utilities', join(app.getPath('home'), 'Applications')];
  const names = new Set<string>();
  for (const d of dirs) { try { for (const f of readdirSync(d)) if (f.endsWith('.app')) names.add(f.slice(0, -4).replace(/,/g, ' ')); } catch { /* missing dir */ } }
  return (appNames = [...names].filter(n => n.length <= 30).sort());
}
function voiceSpawner(): Spawner {
  const fake = process.env.DEVX_VOICE_CMD;                                   // test hook: replace the recognizer with a scripted helper
  if (fake) return () => spawn(process.execPath.includes('Electron') ? 'node' : process.execPath, [fake], { stdio: ['pipe', 'pipe', 'ignore'] });
  const sp = nativeVoiceSpawner(bin('devx-voice'));
  return () => {
    process.env.DEVX_SILENCE = String(S.settings.silenceSec);
    // names/words to expect: the user's own list first, then installed app names ("Warp", "Slack"…) so they are not misheard
    process.env.DEVX_VOCAB = [...S.settings.vocabulary.split(/[,\n]/).map(w => w.trim()).filter(Boolean), ...installedApps()].slice(0, 150).join(',');
    process.env.DEVX_ONDEVICE = S.settings.voiceServer ? '0' : '1';
    return sp();
  };
}
const dispatchGuard = new DispatchGuard(1500);
export const router = new UtteranceRouter(
  { stableMs: 450, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, get enabled() { return S.settings.actWhileSpeaking; } },
  {
    dispatch: (text, early) => {
      if (isMuteCommand(text)) { setMuted(true); return; }                             // "mute" / "stop listening" (unmute: button or ⌘⇧M)
      if (!dispatchGuard.allow(text)) return;                                          // same utterance already sent (partial → final / replay)
      const fast = matchFastPath(text);
      broadcast({ t: 'voice_dispatch', text, early, route: fast ? 'fast' : 'model', label: routeLabel(fast?.say), at: Date.now() });
      void S.rt.orch.submit(text);
    },
    update: (full, sent) => { broadcast({ t: 'voice_dispatch', text: full, early: false, update: true, at: Date.now() });
      if (matchFastPath(full) && !S.rt.orch.active) { void S.rt.orch.submit(full); return; }
      void S.rt.orch.submit(`The user kept talking; their full instruction is: "${full}" (you started on: "${sent}"). Adjust what you are doing to match the full instruction.`); },
    stop: () => { broadcast({ t: 'voice_dispatch', text: 'stop', early: true, at: Date.now() }); if (S.rt.orch.active) void S.rt.orch.emergencyStop('button'); },
  });
// Mic level + partials arrive 20–60×/s: coalesce to ≤30 msgs/s and send to the pill only.
const feed = new PillFeed(snap => { if (S.pill && !S.pill.isDestroyed()) S.pill.webContents.send('devx:event', { t: 'voice_live', ...snap }); }, 30);
let voiceIssue: VoiceIssue | null = null, restartTimer: NodeJS.Timeout | null = null, restartAttempts = 0, readyAt = 0;
function raiseIssue(i: VoiceIssue) { voiceIssue = i; broadcast({ t: 'voice_issue', kind: i.kind, text: i.text, pane: i.pane ?? null, at: Date.now() }); }
function scheduleRestart() {
  if (restartTimer || !S.session || S.muted || isPermissionIssue(voiceIssue)) return;
  if (readyAt && Date.now() - readyAt > 3000) restartAttempts = 0;             // it ran fine for a while → not a crash loop
  const d = restartDelay(restartAttempts++);
  if (d === null) { raiseIssue({ kind: 'died', text: 'Voice stopped — click to retry, or type instead' }); return; }
  restartTimer = setTimeout(() => { restartTimer = null; startVoice(); }, d);
}
function startVoice() {
  if (S.voice?.listening || S.muted) return;
  if (!S.voice) {
    S.voice = new VoiceEngine(voiceSpawner());
    S.voice.events.on(e => {
      if (e.t === 'level') { feed.pushLevel(e.rms); return; }
      if (e.t === 'partial') { S.speaker.stop(); feed.pushPartial(e.text); router.partial(e.text); return; }   // barge-in + act-while-speaking
      if (e.t === 'ready') { router.reset(); voiceIssue = null; readyAt = Date.now(); }
      if (e.t === 'final') { feed.dropPartial(); }
      if (e.t === 'ended') { router.reset(); feed.dropPartial(); }
      if (e.t === 'error') raiseIssue(classifyVoiceError(e.message));
      broadcast({ t: 'voice', ev: e });
      if (e.t === 'final') { if (process.env.DEVX_LOG) console.log(`[voice] heard: ${e.text}`); router.final(e.text); }
      if (e.t === 'ended' || (e.t === 'error' && !isPermissionIssue(voiceIssue))) scheduleRestart();   // keep the mic open for the whole session
    });
  }
  S.voice.start();
}
function stopVoice() { if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; } S.voice?.stop(); feed.dispose(); }
function retryVoice() { restartAttempts = 0; voiceIssue = null; if (S.muted) S.muted = false; startVoice(); }

// ---------------- session ----------------
export function startSession() {
  if (!S.session) { S.session = true; broadcast({ t: 'session', on: true }); }
  S.pill.setBounds(pillBounds()); S.pill.showInactive();      // never steal focus from the app the user (or agent) is working in
  if (S.settings.autoListen) { restartAttempts = 0; startVoice(); }
}
export function endSession() {
  const wasActive = S.rt?.orch.active;
  S.session = false; S.inputMode = false;
  if (wasActive) void S.rt.orch.emergencyStop('button');
  stopVoice(); router.reset(); dispatchGuard.reset(); voiceIssue = null; S.speaker.stop(); S.rt?.overlay.clear();
  if (!S.pill.isDestroyed()) S.pill.hide();
  if (!S.pause.isDestroyed()) S.pause.hide();
  broadcast({ t: 'session', on: false });
}
export function setMuted(on: boolean) {
  S.muted = on; if (on) stopVoice(); else if (S.session) startVoice();
  broadcast({ t: 'mute', muted: on }); buildDockMenu(); return on;
}
function buildDockMenu() {
  if (process.platform !== 'darwin') return;
  app.dock?.setMenu(Menu.buildFromTemplate([
    { label: 'Start Session', click: startSession }, { label: 'End Session', click: endSession },
    { label: S.muted ? 'Unmute Microphone' : 'Mute Microphone', accelerator: MUTE_SHORTCUT, click: () => setMuted(!S.muted) },
    { type: 'separator' }, { label: 'Settings…', click: openSettings }, { label: 'Permissions…', click: openOnboarding }]));
}
const MUTE_SHORTCUT = 'CommandOrControl+Shift+M';
function toggleSession() { if (S.session) endSession(); else startSession(); }

// ---------------- IPC (validated) ----------------
function registerIpc() {
  const guard = <T>(schema: { parse(x: unknown): T }, fn: (v: T) => unknown) => async (_e: Electron.IpcMainInvokeEvent, raw: unknown) => fn(schema.parse(raw));
  ipcMain.handle('devx:submit', guard(Schemas.submit, v => { S.speaker.stop(); if (!S.session) startSession(); return S.rt.orch.submit(v.text); }));
  ipcMain.handle('devx:session:end', () => endSession());
  ipcMain.handle('devx:voice:open-pane', guard(Schemas.openPane, v => { void shell.openExternal(PANE_URLS[v.pane]); }));
  ipcMain.handle('devx:voice:retry', () => { if (S.session) retryVoice(); });
  ipcMain.handle('devx:pause', async () => { const st = S.rt.orch.state; if (st === 'PAUSED' || st === 'INTERRUPTED') await S.rt.orch.resume(); else await S.rt.orch.pause(); });
  ipcMain.handle('devx:mute', () => setMuted(!S.muted));
  ipcMain.handle('devx:approve', guard(Schemas.approve, v => S.rt.approvals.resolve(v.id, v.approved)));
  ipcMain.handle('devx:settings:get', () => S.settings);
  ipcMain.handle('devx:settings:set', guard(Schemas.settingsSet, async v => {
    const reconnect = (v.model !== undefined && v.model !== S.settings.model) || (v.speed !== undefined && v.speed !== S.settings.speed);
    S.settings = { ...S.settings, ...v }; saveSettings(); applySettings();
    if (reconnect) await reconnectProvider();
    broadcast({ t: 'settings', settings: S.settings }); return S.settings;
  }));
  ipcMain.handle('devx:perm:get', () => permissions());
  ipcMain.handle('devx:perm:request', guard(Schemas.permKind, v => requestPermission(v.kind)));
  ipcMain.handle('devx:onboarding:done', () => { S.settings.onboarded = true; saveSettings(); S.onboarding?.close(); startSession(); });
  ipcMain.handle('devx:input-mode', (e, on: unknown) => {
    if (e.sender !== S.pill.webContents) return;
    S.inputMode = on === true; if (S.inputMode) { S.pill.focus(); }
  });
}

// ---------------- boot ----------------
app.whenReady().then(async () => {
  loadSettings();
  if (process.platform === 'darwin') {
    app.dock?.show();
    buildDockMenu();
    const ic = join(resDir, 'apps', 'desktop', 'assets', 'icon.png'); if (existsSync(ic)) app.dock?.setIcon(nativeImage.createFromPath(ic));
  }
  registerIpc(); createPill(); createPause(); createOverlay();
  try { await startRuntime(); applySettings(); } catch (e) { broadcast({ t: 'error', message: `Startup failed: ${(e as Error).message}`, at: Date.now() }); }
  if (!globalShortcut.register(SHORTCUT, toggleSession)) broadcast({ t: 'error', message: `Could not register ${SHORTCUT}`, at: Date.now() });
  globalShortcut.register(MUTE_SHORTCUT, () => setMuted(!S.muted));      // ⌘⇧M mute / unmute
  app.on('activate', () => startSession());                                  // Dock click starts a session
  if (process.env.DEVX_SMOKE || process.env.DEVX_E2E) { (await import('./test-hooks')).run(); return; }
  const p = await permissions();
  if (!S.settings.onboarded || !p.screen || !p.accessibility) openOnboarding(); else startSession();
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); stopVoice(); S.speaker.stop(); void S.rt?.shutdown(); });
app.on('window-all-closed', () => { /* stays alive: Dock + shortcut */ });
