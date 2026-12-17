import { Emitter } from '@visionsky/shared';
import type { AgentProvider, ProviderCapabilities, ProviderEvent, ProviderStartOptions } from './index.js';
import { UnsupportedCapability } from './index.js';

export interface MockApi {
  say(text: string, final?: boolean): void;
  /** Invoke a VisionSky tool (goes through the real executor + safety path). */
  tool(name: string, input: Record<string, unknown>): Promise<unknown>;
  /** Resolves with the next steering message sent mid-task, or null if aborted. */
  nextMessage(): Promise<string | null>;
  aborted(): boolean;
}
export type MockScript = (api: MockApi, firstMessage: string) => Promise<void>;

/** Deterministic provider for automated tests: runs a script that calls tools like a model would. */
export class MockProvider implements AgentProvider {
  readonly id = 'mock';
  readonly capabilities: ProviderCapabilities = { liveAudioInput: false, liveVideoInput: false, imageInput: true, audioOutput: false, toolCalling: true, midTaskMessages: true, localOnly: true };
  readonly events = new Emitter<ProviderEvent>();
  private inbox: Array<string | null> = []; private waiter: ((m: string | null) => void) | null = null;
  private abort = false;
  constructor(private script: MockScript, private invoke: (name: string, input: Record<string, unknown>) => Promise<unknown>) {}
  async connect(_o: ProviderStartOptions) { this.events.emit({ t: 'session', id: 'mock-session' }); }
  async disconnect() { this.abort = true; this.push(null); }
  lastImages: string[] = [];
  async sendText(text: string, images: string[] = []) {
    this.lastImages = images;
    this.abort = false;
    if (this.running) { this.push(text); return; }
    this.running = true;
    const api: MockApi = {
      say: (t, final = false) => this.events.emit({ t: 'text', text: t, final }),
      tool: async (n, i) => { if (this.abort) throw new Error('aborted'); this.events.emit({ t: 'tool_use', name: n, input: i }); return this.invoke(n, i); },
      nextMessage: () => new Promise(res => { const q = this.inbox.shift(); if (q !== undefined) res(q); else this.waiter = res; }),
      aborted: () => this.abort,
    };
    void this.script(api, text).then(() => this.events.emit({ t: 'turn_done', ok: !this.abort }))
      .catch(e => this.events.emit({ t: 'turn_done', ok: false, summary: String(e?.message ?? e) }))
      .finally(() => { this.running = false; });
  }
  private running = false;
  private push(m: string | null) { if (this.waiter) { const w = this.waiter; this.waiter = null; w(m); } else this.inbox.push(m); }
  async sendAudio(_p: Uint8Array): Promise<void> { throw new UnsupportedCapability('liveAudioInput', this.id); }
  async sendVideoFrame(_j: Uint8Array, _t: number): Promise<void> { throw new UnsupportedCapability('liveVideoInput', this.id); }
  async interrupt() { this.abort = true; this.push(null); }
  async reconnect() { this.abort = false; }
}
