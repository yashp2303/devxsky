import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { TOOLS, toRequest, type ActionExecutor } from '@visionsky/agent-orchestrator';

/** Loopback-only, bearer-token-protected MCP server exposing VisionSky's computer tools to Claude Code. */
export class ToolHost {
  readonly token = randomBytes(24).toString('hex');
  private srv: http.Server | null = null;
  port = 0;
  constructor(private exec: ActionExecutor) {}
  get url() { return `http://127.0.0.1:${this.port}/mcp`; }

  private build(): McpServer {
    const s = new McpServer({ name: 'visionsky', version: '0.1.0' });
    for (const t of TOOLS) {
      s.tool(t.name, t.description, t.shape, async (input: Record<string, unknown>) => {
        const r = await this.exec.run(toRequest(t.name, input));
        const content: any[] = [{ type: 'text', text: r.text }];
        if (r.shot) content.push({ type: 'image', data: r.shot.base64, mimeType: 'image/jpeg' });
        return { content, isError: r.isError };
      });
    }
    return s;
  }

  async start(): Promise<void> {
    this.srv = http.createServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${this.token}`) { res.writeHead(401).end('unauthorized'); return; }
      if (req.url !== '/mcp') { res.writeHead(404).end(); return; }
      const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
      let body: unknown; try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined; } catch { res.writeHead(400).end(); return; }
      // Stateless: fresh server+transport per request (tools are stateless; state lives in the executor).
      const server = this.build();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    });
    await new Promise<void>(r => this.srv!.listen(0, '127.0.0.1', r));
    this.port = (this.srv.address() as import('node:net').AddressInfo).port;
  }
  async stop() { await new Promise<void>(r => this.srv ? this.srv.close(() => r()) : r()); }
}
export * from './runtime.js';
