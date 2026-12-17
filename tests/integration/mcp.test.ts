import { describe, it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { build } from '../fixtures/harness';
import { ToolHost } from '@visionsky/mcp-server';

describe('MCP tool host (what Claude Code connects to)', () => {
  it('rejects unauthenticated requests', async () => {
    const h = build(async () => {}); const host = new ToolHost(h.exec); await host.start();
    const r = await fetch(host.url, { method: 'POST', body: '{}' }); expect(r.status).toBe(401);
    const r2 = await fetch(host.url, { method: 'POST', headers: { Authorization: 'Bearer wrong' }, body: '{}' }); expect(r2.status).toBe(401);
    await host.stop();
  });
  it('lists tools and executes through the safety executor; returns an image', async () => {
    const h = build(async () => {}); await h.orch.submit('x'); // arms token
    const host = new ToolHost(h.exec); await host.start();
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(host.url), { requestInit: { headers: { Authorization: `Bearer ${host.token}` } } }));
    const tools = (await c.listTools()).tools.map(t => t.name);
    expect(tools).toEqual(expect.arrayContaining(['screenshot', 'click', 'type_text', 'press_key', 'read_ui', 'annotate', 'open_app']));
    expect(tools.some(t => /bash|write|edit/i.test(t))).toBe(false);
    const r: any = await c.callTool({ name: 'click', arguments: { x: 10, y: 10 } });
    expect(r.content.some((x: any) => x.type === 'image')).toBe(true);
    expect(h.native.count('click')).toBe(1);
    await c.close(); await host.stop();
  });
  it('sensitive click via MCP is held for approval (not executed)', async () => {
    const h = build(async () => {}, { approvalMs: 100 }); h.native.front = { app: 'Mail', windowTitle: 'x' }; await h.orch.submit('x');
    const host = new ToolHost(h.exec); await host.start();
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(host.url), { requestInit: { headers: { Authorization: `Bearer ${host.token}` } } }));
    const r: any = await c.callTool({ name: 'click', arguments: { x: 640, y: 400, intent: 'Send' } });
    expect(r.isError).toBe(true); expect(h.native.count('click')).toBe(0);
    await c.close(); await host.stop();
  });
});
