import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Emitter } from '@visionsky/shared';

export type NativeEvent = { event: 'takeover'; kind: 'mouse' | 'keyboard'; from?: number[]; to?: number[] } | { event: 'estop' } | { event: 'hotkey'; name: string };
export class NativeError extends Error {}

/** Transport to the devx-native daemon (NDJSON over stdio). Swappable for tests. */
export interface NativeTransport {
  call(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<any>;
  events: Emitter<NativeEvent>;
  close(): void;
}

export class NativeBridge implements NativeTransport {
  events = new Emitter<NativeEvent>();
  private proc: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private waiting = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; timer: NodeJS.Timeout }>();
  constructor(binPath: string) {
    // DEVX_EXCLUDE_PID: the app whose windows (pill, overlay, pause) the model's screen capture must leave out
    this.proc = spawn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, DEVX_EXCLUDE_PID: process.env.DEVX_EXCLUDE_PID || String(process.pid) } });
    createInterface({ input: this.proc.stdout }).on('line', line => {
      let m: any; try { m = JSON.parse(line); } catch { return; }
      if (m.event) { this.events.emit(m as NativeEvent); return; }
      const w = this.waiting.get(m.id); if (!w) return;
      this.waiting.delete(m.id); clearTimeout(w.timer);
      m.ok ? w.res(m.data) : w.rej(new NativeError(m.error ?? 'native error'));
    });
    this.proc.on('exit', () => { for (const [, w] of this.waiting) { clearTimeout(w.timer); w.rej(new NativeError('native daemon exited')); } this.waiting.clear(); });
  }
  call(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<any> {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.waiting.delete(id); rej(new NativeError(`native call ${cmd} timed out`)); }, timeoutMs);
      this.waiting.set(id, { res, rej, timer });
      this.proc.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n');
    });
  }
  close(): void { this.proc.kill(); }
}

export interface Shot { base64: string; width: number; height: number; ms: number; hash: string; newFrame?: boolean }
export interface UiElement { role: string; label: string; x: number; y: number; w: number; h: number }

/**
 * High-level computer control. All coordinates in/out are in SCREENSHOT PIXEL space
 * (what the model sees); conversion to screen points happens here, in one place.
 */
export class ComputerController {
  private scale = 1; private scaleKnown = false;
  async ensureScale() { if (!this.scaleKnown) await this.screenshot(); }
             // screen points per screenshot pixel
  private lastUi: UiElement[] = [];
  private shotDir: string;
  private shotSeq = 0;
  constructor(public native: NativeTransport, private maxWidth = 1280) {
    this.shotDir = join(tmpdir(), 'visionsky-shots'); mkdirSync(this.shotDir, { recursive: true });
  }
  async permissions(): Promise<{ accessibility: boolean; screenRecording: boolean }> { return this.native.call('permissions'); }
  async requestPermissions(): Promise<{ accessibility: boolean; screenRecording: boolean }> { return this.native.call('request_permissions'); }
  async front(): Promise<{ app?: string; windowTitle?: string; bundleId?: string }> { return this.native.call('front'); }

  /** fresh=true: wait for a frame captured after the last agent input (post-action verification). */
  async screenshot(fresh = false): Promise<Shot> {
    const t0 = Date.now();
    const path = join(this.shotDir, `shot-${process.pid}-${t0}-${++this.shotSeq}.jpg`); // unique: concurrent captures must never share a file
    const r = await this.native.call('screenshot', { path, maxWidth: this.maxWidth, fresh }, 20_000);
    this.scale = r.screenWidth / r.width; this.scaleKnown = true;
    const buf = readFileSync(path);
    // Cheap frame fingerprint for dedupe: sampled bytes.
    let h = 0; for (let i = 0; i < buf.length; i += Math.max(1, Math.floor(buf.length / 4096))) h = (h * 31 + buf[i]!) | 0;
    try { (await import('node:fs')).unlinkSync(path); } catch { /* ignore */ }
    return { base64: buf.toString('base64'), width: r.width, height: r.height, ms: Date.now() - t0, hash: String(h), newFrame: r.newFrame };
  }
  private pt(x: number, y: number) { return { x: Math.round(x * this.scale), y: Math.round(y * this.scale) }; }
  toPoints(px: number, py: number) { return { x: px * this.scale, y: py * this.scale }; }

  setFocusedValue(value: string): Promise<{ ok: boolean; value?: string }> { return this.native.call('set_focused_value', { value }); }
  async readUi(limit = 120, app?: string): Promise<UiElement[]> {
    const r = await this.native.call('ax', app ? { limit, app } : { limit }, 10_000);
    // AX coordinates are in points; convert to screenshot pixels for consistency with the model's view.
    this.lastUi = (r.elements as UiElement[]).map(e => ({ ...e, x: Math.round(e.x / this.scale), y: Math.round(e.y / this.scale), w: Math.round(e.w / this.scale), h: Math.round(e.h / this.scale) }));
    return this.lastUi;
  }
  /** Smallest known interactive element containing the pixel (from the last readUi snapshot). */
  elementAt(x: number, y: number): UiElement | undefined {
    return this.lastUi.filter(e => Math.abs(x - e.x) <= e.w / 2 && Math.abs(y - e.y) <= e.h / 2 && e.role !== 'AXStaticText')
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
  }
  async arm() { await this.native.call('arm'); }
  async disarm() { await this.native.call('disarm'); }
  async clearYield() { await this.native.call('yield_clear'); }
  move(x: number, y: number) { return this.native.call('move', this.pt(x, y)); }
  click(x: number, y: number) { return this.native.call('click', this.pt(x, y)); }
  doubleClick(x: number, y: number) { return this.native.call('double_click', this.pt(x, y)); }
  rightClick(x: number, y: number) { return this.native.call('right_click', this.pt(x, y)); }
  drag(x: number, y: number, x2: number, y2: number) { const a = this.pt(x, y), b = this.pt(x2, y2); return this.native.call('drag', { x: a.x, y: a.y, x2: b.x, y2: b.y }); }
  scroll(dx: number, dy: number) { return this.native.call('scroll', { dx, dy }); }
  type(text: string) { return this.native.call('type', { text }, 30_000); }
  key(combo: string) { return this.native.call('key', { combo }); }
  openUrl(url: string) { return this.native.call('open_url', { url }, 15_000); }
  openApp(name: string) { return this.native.call('open_app', { name }, 20_000); }
  close() { this.native.close(); }
}
