import { describe, it, expect, afterAll } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { NativeBridge } from '@visionsky/computer-control';

const BIN = new URL('../../.build/devx-native', import.meta.url).pathname;
const ok = process.platform === 'darwin' && existsSync(BIN);
const d = ok ? describe : describe.skip;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

d('devx-native (REAL macOS daemon)', () => {
  const a = new NativeBridge(BIN); const user = new NativeBridge(BIN); // "user" = second process posting HID events
  afterAll(() => { a.close(); user.close(); });

  it('ping + permissions granted', async () => {
    expect((await a.call('ping')).pong).toBe(true);
    const p = await a.call('permissions'); expect(p.accessibility).toBe(true); expect(p.screenRecording).toBe(true);
  });
  it('displays + frontmost app', async () => {
    const d = await a.call('displays'); expect(d.displays.length).toBeGreaterThan(0);
    expect((await a.call('front')).app).toBeTruthy();
  });
  it('screenshot: real JPEG, ≤1280 wide, latency measured', async () => {
    const p = '/tmp/devx-test-shot.jpg'; const t0 = Date.now();
    const r = await a.call('screenshot', { path: p, maxWidth: 1280 }, 20000);
    console.log(`[perf] screenshot ${Date.now() - t0}ms ${r.width}x${r.height}`);
    expect(r.width).toBeLessThanOrEqual(1280); expect(statSync(p).size).toBeGreaterThan(5000);
  });
  it('Fn + Option hotkey: fires alone, not for Option only or Fn+Option+arrow, re-arms after release', async () => {
    const sim = '/tmp/devx-sim-fn-option';
    execFileSync('swiftc', ['-O', new URL('../../scripts/sim-fn-option.swift', import.meta.url).pathname, '-o', sim]);
    let n = 0; const off = a.events.on(e => { if (e.event === 'hotkey') n++; });
    const press = async (m: string) => { execFileSync(sim, [m]); await wait(400); return n; };
    expect(await press('combo')).toBe(1);
    expect(await press('optiononly')).toBe(1);
    expect(await press('witharrow')).toBe(1);
    expect(await press('combo')).toBe(2);
    off();
  }, 60_000);
  it('accessibility tree readable', async () => { const r = await a.call('ax', { limit: 50 }); expect(Array.isArray(r.elements)).toBe(true); });
  it('pointer move lands where asked', async () => {
    await a.call('move', { x: 300, y: 300 }); await wait(60); const c = await a.call('cursor');
    expect(Math.abs(c.x - 300)).toBeLessThanOrEqual(2); expect(Math.abs(c.y - 300)).toBeLessThanOrEqual(2);
  });
  it('user MOUSE takeover is detected while armed, then agent input is refused', async () => {
    await a.call('move', { x: 400, y: 400 }); await a.call('arm'); await wait(500);
    const ev = new Promise<any>(res => a.events.on(e => { if (e.event === 'takeover') res(e); }));
    const t0 = Date.now(); await user.call('move', { x: 700, y: 500 });
    const e = await Promise.race([ev, wait(2000).then(() => null)]);
    console.log(`[perf] takeover detection ${Date.now() - t0}ms`);
    expect(e).toMatchObject({ event: 'takeover', kind: 'mouse' });
    await expect(a.call('click', { x: 10, y: 10 })).rejects.toThrow('user_has_control');
    await a.call('yield_clear'); await a.call('disarm');
  });
  it('agent’s own movement does NOT trigger takeover (no false positive)', async () => {
    let fired = false; const off = a.events.on(e => { if (e.event === 'takeover') fired = true; });
    await a.call('arm'); await a.call('move', { x: 500, y: 300 }); await a.call('move', { x: 200, y: 600 }); await a.call('move', { x: 600, y: 200 });
    await wait(600); off.call?.(null); await a.call('disarm'); expect(fired).toBe(false);
  });
  it('user KEYBOARD takeover detected (F13 from other process)', async () => {
    await a.call('move', { x: 450, y: 450 }); await a.call('arm'); await wait(600);
    const ev = new Promise<any>(res => a.events.on(e => { if (e.event === 'takeover' && e.kind === 'keyboard') res(e); }));
    await user.call('key', { combo: 'f13' });
    expect(await Promise.race([ev, wait(2000).then(() => null)])).toMatchObject({ kind: 'keyboard' });
    await a.call('yield_clear'); await a.call('disarm');
  });
  it('double-tap Escape emits estop; single Escape does not', async () => {
    let n = 0; a.events.on(e => { if (e.event === 'estop') n++; });
    await user.call('key', { combo: 'escape' }); await wait(900); expect(n).toBe(0);
    const t0 = Date.now(); await user.call('key', { combo: 'escape' }); await wait(90); await user.call('key', { combo: 'escape' }); await wait(300);
    console.log(`[perf] estop detect ≤${Date.now() - t0}ms`); expect(n).toBe(1);
  });
});
