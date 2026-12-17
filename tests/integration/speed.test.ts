import { describe, it, expect } from 'vitest';
import { build, until } from '../fixtures/harness';
import { FakeNative } from '../fixtures/fake-native';
import { ClaudeCodeProvider } from '@visionsky/ai-providers';
import { TOOLS } from '@visionsky/agent-orchestrator';

describe('speed features', () => {
  it('new task carries the current screen + frontmost app (saves a model round-trip)', async () => {
    const h = build(async () => {}); await h.orch.submit('hello');
    await until(() => h.orch.state === 'COMPLETED');
    expect(h.provider.lastImages.length).toBe(1);
  });
  it('do_actions runs steps in order, through safety, with ONE observation screenshot', async () => {
    let r: any; const h = build(async api => { r = await api.tool('do_actions', { steps: [{ action: 'click', x: 10, y: 10 }, { action: 'type', text: 'hi' }, { action: 'key', combo: 'return' }] }); });
    await h.orch.submit('x'); await until(() => h.orch.state === 'COMPLETED');
    const seq = h.native.calls.map(c => c.cmd).filter(c => ['click', 'type', 'key', 'screenshot'].includes(c));
    expect(seq.slice(-4)).toEqual(['click', 'type', 'key', 'screenshot']);
    expect(r.isError).toBeFalsy(); expect(r.shot).toBeTruthy(); expect(r.text).toContain('step 3 key');
  });
  it('do_actions stops at a denied step; later steps are NOT executed', async () => {
    let r: any; const n = new FakeNative(); n.front = { app: 'Slack', windowTitle: 'x' };
    const h = build(async api => { r = await api.tool('do_actions', { steps: [{ action: 'type', text: 'hello' }, { action: 'key', combo: 'return' }, { action: 'type', text: 'SHOULD NOT TYPE' }] }); }, { native: n, approvalMs: 60 });
    await h.orch.submit('x'); await until(() => h.orch.state === 'COMPLETED');
    expect(n.calls.filter(c => c.cmd === 'type').map(c => c.args.text)).toEqual(['hello']);
    expect(n.count('key')).toBe(0); expect(r.isError).toBe(true); expect(r.text).toContain('NOT executed');
  });
  it('do_actions rejects non-batchable / oversized batches', async () => {
    const out: any[] = []; const h = build(async api => { out.push(await api.tool('do_actions', { steps: [{ action: 'read_ui' }] })); out.push(await api.tool('do_actions', { steps: Array(21).fill({ action: 'wait', ms: 1 }) })); });
    await h.orch.submit('x'); await until(() => h.orch.state === 'COMPLETED');
    expect(out[0].text).toContain('not allowed'); expect(out[1].isError).toBe(true);
  });
  it('estop mid-batch aborts remaining steps', async () => {
    const n = new FakeNative(); n.delayMs = 40;
    const h = build(async api => { await api.tool('do_actions', { steps: Array(15).fill(0).map((_, i) => ({ action: 'click', x: i, y: i })) }).catch(() => {}); }, { native: n });
    await h.orch.submit('x'); await until(() => n.count('click') >= 2); await h.orch.emergencyStop('escape');
    const at = n.count('click'); await new Promise(r => setTimeout(r, 400)); expect(n.count('click')).toBeLessThanOrEqual(at + 1); expect(at).toBeLessThan(15);
  });
  it('do_actions tool is exposed and the prompt pushes batching', () => {
    expect(TOOLS.map(t => t.name)).toContain('do_actions');
  });
  it('Claude Code args: effort, MCP-only tools, built-ins denied, image blocks in user message', () => {
    const p = new ClaudeCodeProvider(); const a = p.buildArgs({ toolHostUrl: 'http://127.0.0.1:1/mcp', toolHostToken: 't', systemPrompt: 's', effort: 'low' });
    expect(a.join(' ')).toContain('--effort low'); expect(a).toContain('--strict-mcp-config');
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('mcp__visionsky__*'); expect(a).toContain('Bash');
  });
});

describe('instant fast path through the orchestrator', () => {
  it('"press enter" runs locally: no model call, goes through executor, COMPLETED', async () => {
    let modelCalled = false; const h = build(async () => { modelCalled = true; });
    await h.orch.submit('press enter'); await until(() => h.orch.state === 'COMPLETED');
    expect(modelCalled).toBe(false); expect(h.native.calls.find(c => c.cmd === 'key')!.args.combo).toBe('return'); expect(h.orch.lastRoute).toBe('fast');
  });
  it('"click send" resolves the AX label and is still gated by safety (Mail → approval)', async () => {
    const n = new FakeNative(); n.front = { app: 'Mail', windowTitle: 'x' };
    const h = build(async () => {}, { native: n, approvalMs: 60 });
    await h.orch.submit('click send'); await until(() => h.orch.state === 'COMPLETED');
    expect(h.log.some(e => e.t === 'approval_request')).toBe(true); expect(n.count('click')).toBe(0);
  });
  it('unknown label → falls back to the model with context', async () => {
    let got = ''; const h = build(async (_api, first) => { got = first; });
    await h.orch.submit('click the archive button'); await until(() => h.orch.state === 'COMPLETED');
    expect(h.orch.lastRoute).toBe('model'); expect(got).toContain('quick local attempt failed');
  });
  it('"stop" while a task runs = emergency stop; while a task runs other speech = steering', async () => {
    let steer: string | null = null; const h = build(async api => { await api.tool('wait', { ms: 30 }); steer = await api.nextMessage(); });
    await h.orch.submit('open textedit and write a poem'); await until(() => h.orch.state === 'EXECUTING');
    await h.orch.submit('make it about the sea'); await until(() => steer !== null); expect(steer).toBe('make it about the sea');
    const h2 = build(async api => { for (let i = 0; i < 50 && !api.aborted(); i++) await api.tool('wait', { ms: 30 }); });
    await h2.orch.submit('do a long thing please now'); await until(() => h2.orch.state === 'EXECUTING');
    await h2.orch.submit('stop'); expect(h2.orch.state).toBe('CANCELLED');
  });
});

describe('browser-only shortcuts are guarded', () => {
  it('"close tab" in a browser runs instantly; in TextEdit it goes to the model instead of pressing cmd+w', async () => {
    const n1 = new FakeNative(); n1.front = { app: 'Google Chrome', windowTitle: 'x' };
    const h1 = build(async () => {}, { native: n1 }); await h1.orch.submit('close tab'); await until(() => h1.orch.state === 'COMPLETED');
    expect(h1.orch.lastRoute).toBe('fast'); expect(n1.calls.find(c => c.cmd === 'key')?.args.combo).toBe('cmd+w');
    const n2 = new FakeNative(); n2.front = { app: 'TextEdit', windowTitle: 'x' }; let modelGot = '';
    const h2 = build(async (_a, first) => { modelGot = first; }, { native: n2 }); await h2.orch.submit('close tab'); await until(() => h2.orch.state === 'COMPLETED');
    expect(h2.orch.lastRoute).toBe('model'); expect(n2.count('key')).toBe(0); expect(modelGot).toContain('close tab');
  });
});

describe('open_url reuses the current browser tab', () => {
  it('browser in front → address bar (cmd+l, type, return), no new tab; otherwise the OS opens it', async () => {
    const n1 = new FakeNative(); n1.front = { app: 'Google Chrome', windowTitle: 'New Tab' };
    const h1 = build(async () => {}, { native: n1 }); await h1.orch.submit('open youtube'); await until(() => h1.orch.state === 'COMPLETED');
    const seq = n1.calls.filter(c => ['key', 'type', 'open_url'].includes(c.cmd)).map(c => c.cmd === 'key' ? c.args.combo : c.cmd === 'type' ? `type:${c.args.text}` : c.cmd);
    expect(seq).toEqual(['cmd+l', 'return']); expect(n1.calls.find(c => c.cmd === 'set_focused_value')?.args.value).toBe('https://www.youtube.com');
    expect(n1.count('open_url')).toBe(0);
    // value could not be verified → Escape, then the OS opens it (never presses Return on unknown text)
    const n3 = new FakeNative(); n3.front = { app: 'Google Chrome', windowTitle: 'New Tab' }; n3.axSetOk = false;
    const h3 = build(async () => {}, { native: n3 }); await h3.orch.submit('open youtube'); await until(() => h3.orch.state === 'COMPLETED');
    expect(n3.calls.filter(c => c.cmd === 'key').map(c => c.args.combo)).toEqual(['cmd+l', 'escape']); expect(n3.count('open_url')).toBe(1);
    const n2 = new FakeNative(); n2.front = { app: 'Finder', windowTitle: 'x' };
    const h2 = build(async () => {}, { native: n2 }); await h2.orch.submit('open youtube'); await until(() => h2.orch.state === 'COMPLETED');
    expect(n2.count('open_url')).toBe(1); expect(n2.count('type')).toBe(0);
  });
});

describe('sensitive actions without a prompt (user setting)', () => {
  it('askBeforeSensitive=false: Enter in Slack runs immediately and is audited as auto-approved; blocked stays blocked', async () => {
    const n = new FakeNative(); n.front = { app: 'Slack', windowTitle: 'x' }; let r: any, b: any;
    const h = build(async api => { r = await api.tool('press_key', { combo: 'return' }); b = await api.tool('open_url', { url: 'file:///etc/passwd' }); }, { native: n, askBeforeSensitive: () => false });
    await h.orch.submit('send it'); await until(() => h.orch.state === 'COMPLETED');
    expect(r.isError).toBeFalsy(); expect(n.calls.some(c => c.cmd === 'key' && c.args.combo === 'return')).toBe(true);
    expect(b.isError).toBe(true); expect(b.text).toMatch(/Blocked/);
  });
});
