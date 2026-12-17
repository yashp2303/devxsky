import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Emitter } from '@visionsky/shared';
import type { AgentProvider, ProviderCapabilities, ProviderEvent, ProviderStartOptions } from './index.js';
import { UnsupportedCapability } from './index.js';

/** Tools Claude Code may NOT use: VisionSky is the only hands. */
export const DENY_BUILTIN = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Read', 'Glob', 'Grep', 'Task', 'Agent', 'TodoWrite'];

export interface ClaudeCodeOptions { bin?: string; model?: string; extraArgs?: string[]; /** default true: background warm-up turn + standby process */ warmup?: boolean }

/**
 * Drives the user's local Claude Code CLI as the agent brain, headless, over stream-json.
 * Claude Code has no live audio/video: voice is transcribed locally before sendText; vision is via
 * screenshots returned by VisionSky's MCP `screenshot`/action tools.
 */
export class ClaudeCodeProvider implements AgentProvider {
  readonly id = 'claude-code';
  readonly capabilities: ProviderCapabilities = { liveAudioInput: false, liveVideoInput: false, imageInput: true, audioOutput: false, toolCalling: true, midTaskMessages: true, localOnly: false };
  readonly events = new Emitter<ProviderEvent>();
  private proc: ChildProcessWithoutNullStreams | null = null;
  private sessionId: string | null = null;
  private opts: ProviderStartOptions | null = null;
  private tmp = mkdtempSync(join(tmpdir(), 'visionsky-cc-'));
  private turnOpen = false;
  /** A hidden warm-up turn is running: its output is swallowed (primes the process + prompt cache). */
  private warming = false;
  constructor(private cc: ClaudeCodeOptions = {}) {}

  buildArgs(o: ProviderStartOptions): string[] {
    const mcp = { mcpServers: { visionsky: { type: 'http', url: o.toolHostUrl, headers: { Authorization: `Bearer ${o.toolHostToken}` } } } };
    const cfg = join(this.tmp, 'mcp.json'); writeFileSync(cfg, JSON.stringify(mcp), { mode: 0o600 });
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--mcp-config', cfg, '--strict-mcp-config',
      '--allowedTools', 'mcp__visionsky__*',
      '--disallowedTools', ...DENY_BUILTIN,
      '--permission-mode', 'default',
      '--append-system-prompt', o.systemPrompt];
    const model = this.cc.model ?? o.model; if (model) args.push('--model', model);
    if (o.effort) args.push('--effort', o.effort);
    if (this.sessionId) args.push('--resume', this.sessionId);
    return [...args, ...(this.cc.extraArgs ?? [])];
  }

  async connect(o: ProviderStartOptions): Promise<void> {
    this.opts = o; await this.spawnProc();
  }
  private async spawnProc(): Promise<void> {
    if (!this.opts) throw new Error('not connected');
    const p = spawn(this.cc.bin ?? 'claude', this.buildArgs(this.opts), { cwd: this.opts.cwd ?? this.tmp, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } });
    this.proc = p;
    createInterface({ input: p.stdout }).on('line', l => this.onLine(l));
    let errBuf = ''; p.stderr.on('data', d => { errBuf = (errBuf + d).slice(-2000); });
    // Warm-up: the first request on a new process is ~1.5 s slower (boot + uncached system prompt/tools). Pay that now,
    // in the background, so the user's command does not. Its events are swallowed; a real message queued meanwhile runs next.
    if (this.cc.warmup !== false) {
      this.warming = true;
      p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '(warm-up, not from the user) Reply with just: ok' }] } }) + '\n');
    }
    p.on('exit', code => {
      if (this.proc === p) { this.proc = null; if (this.turnOpen) { this.turnOpen = false; this.events.emit({ t: 'turn_done', ok: false, summary: `claude exited (${code}) ${errBuf.trim().slice(-300)}` }); } }
    });
  }
  private onLine(line: string) {
    let m: any; try { m = JSON.parse(line); } catch { return; }
    if (this.warming) { if (m.type === 'result') { this.warming = false; if (m.session_id) this.sessionId = m.session_id; } return; }
    switch (m.type) {
      case 'system': if (m.session_id) { this.sessionId = m.session_id; this.events.emit({ t: 'session', id: m.session_id }); } break;
      case 'stream_event': {
        const d = m.event?.delta; if (d?.type === 'text_delta' && d.text) this.events.emit({ t: 'text', text: d.text, final: false });
        break;
      }
      case 'assistant':
        for (const c of m.message?.content ?? []) {
          if (c.type === 'tool_use') this.events.emit({ t: 'tool_use', name: String(c.name).replace(/^mcp__visionsky__/, ''), input: c.input });
          else if (c.type === 'text' && c.text) this.events.emit({ t: 'text', text: c.text, final: true });
        }
        break;
      case 'result':
        this.turnOpen = false;
        if (m.session_id) this.sessionId = m.session_id;
        this.events.emit({ t: 'turn_done', ok: !m.is_error, summary: typeof m.result === 'string' ? m.result : undefined });
        break;
    }
  }
  async sendText(text: string, images: string[] = []): Promise<void> {
    if (!this.proc) await this.spawnProc();
    this.turnOpen = true;
    // stream-json input: additional user messages sent mid-turn are queued by Claude Code and seen by the model.
    const content: unknown[] = [{ type: 'text', text }, ...images.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }))];
    this.proc!.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  }
  async interrupt(): Promise<void> {
    // Hard interrupt: kill the process; the session is resumable via --resume on next sendText.
    const p = this.proc; this.proc = null;
    if (p) { p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 1500).unref(); }
    this.warming = false;
    if (this.turnOpen) { this.turnOpen = false; this.events.emit({ t: 'turn_done', ok: false, summary: 'interrupted' }); }
    this.standby();
  }
  /** Keep a warm process ready after a stop/takeover so the next command does not pay a cold start. */
  private standby() { if (this.cc.warmup === false) return; setTimeout(() => { if (!this.proc && this.opts) void this.spawnProc().catch(() => {}); }, 150).unref(); }
  /** New task, new small conversation (old screenshots no longer slow every reply). */
  async fresh(): Promise<void> {
    if (this.turnOpen) return;                                   // never drop a running turn
    const p = this.proc; this.proc = null; this.warming = false; this.sessionId = null;
    if (p) { p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 1500).unref(); }
    if (this.opts) await this.spawnProc();
  }
  async disconnect(): Promise<void> { await this.interrupt(); this.opts = null; }
  async reconnect(): Promise<void> { await this.interrupt(); await this.spawnProc(); }
  async sendAudio(_p: Uint8Array): Promise<void> { throw new UnsupportedCapability('liveAudioInput', this.id); }
  async sendVideoFrame(_j: Uint8Array, _t: number): Promise<void> { throw new UnsupportedCapability('liveVideoInput', this.id); }
}
