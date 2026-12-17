import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url).pathname;
const fakeVoice = root + 'tests/fixtures/fake-voice.mjs';
const run = (env: Record<string, string>, ms: number) => spawnSync('npx', ['electron', 'apps/desktop'], { cwd: root, env: { ...process.env, DEVX_VOICE_CMD: fakeVoice, ...env }, timeout: ms, encoding: 'utf8' });
const ok = process.platform === 'darwin' && existsSync(root + '.build/devx-native');

(ok ? describe : describe.skip)('desktop app — REAL Electron launch (no model calls)', () => {
  it('pill UI, pause button, hardening, IPC validation, auto-listen, stop, overlay coords, capture exclusion', () => {
    spawnSync('node', ['scripts/build-desktop.mjs'], { cwd: root });
    const f = '/tmp/devx-smoke-test.json'; rmSync(f, { force: true }); writeFileSync('/tmp/devx-voice-once', '1');
    run({ DEVX_SMOKE: f }, 90_000);
    const r = JSON.parse(readFileSync(f, 'utf8'));
    expect(r).toMatchObject({ pillVisible: true, pillOnTop: true, pillSize: [420, 64], pillCentered: true, pillNearBottom: true, pillLabel: 'Control computer',
      pauseHiddenWhenIdle: true, overlayVisible: true, overlayFocusable: false, pauseFocusable: false, shortcutRegistered: true, rendererNoNode: true,
      voiceAutoStarted: true, stopEndsSession: true, overlayCornerAlpha: 0, overlayGreenPixelsInModelView: 0, captureEngine: 'sck' });
    expect(r.prefs).toEqual([[true, false, true], [true, false, true], [true, false, true]]);
    expect(r.badIpcRejected).toEqual(Array(5).fill('rejected'));
    expect(r.overlayBBoxPts.x0).toBeGreaterThan(215); expect(r.overlayBBoxPts.x0).toBeLessThan(245);
    expect(r.overlayBBoxPts.x1).toBeGreaterThan(695); expect(r.overlayBBoxPts.x1).toBeLessThan(725);
    // agent cursor on click: the VisionSky mark (blue cloud + dark pointer) is drawn with the pointer tip on the target
    expect(r.cursorPixels.blue).toBeGreaterThan(200); expect(r.cursorPixels.dark).toBeGreaterThan(40);
    expect(Math.abs(r.cursorTipPts.x - 700)).toBeLessThan(6); expect(Math.abs(r.cursorTipPts.y - 400)).toBeLessThan(6);
  }, 120_000);
});

// Live E2E: real Claude Code + real mouse/keyboard. Opt-in because it takes over the machine and spends model usage.
(ok && process.env.RUN_LIVE ? describe : describe.skip)('desktop app — LIVE end-to-end with Claude Code', () => {
  it('12 scenarios: voice browser session, voice fast path, act-while-speaking, voice stop, clicks, text task, annotate, approval deny, takeover+resume, double-Esc, voice→Claude, global shortcut', () => {
    const f = '/tmp/devx-e2e-test.json'; rmSync(f, { force: true }); rmSync('/tmp/devx-voice-once', { force: true });
    run({ DEVX_E2E: f }, 2_400_000);
    const res = JSON.parse(readFileSync(f, 'utf8')) as Array<{ name: string; status: string; detail: any }>;
    for (const r of res) console.log(`${r.status.padEnd(12)} ${r.name} ${JSON.stringify(r.detail)}`);
    expect(res.length).toBe(12); expect(res.filter(r => r.status === 'FAIL')).toEqual([]);
  }, 2_450_000);
});
