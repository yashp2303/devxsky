import { homedir } from 'node:os';
import { join } from 'node:path';
import { DevxEvent, Emitter } from '@visionsky/shared';
import { ApprovalBroker, AuditLog } from '@visionsky/safety';
import { ComputerController, NativeBridge } from '@visionsky/computer-control';
import { OverlayEngine } from '@visionsky/overlay-engine';
import { ActionExecutor, Orchestrator, SYSTEM_PROMPT } from '@visionsky/agent-orchestrator';
import { ClaudeCodeProvider, type AgentProvider } from '@visionsky/ai-providers';
import { ToolHost } from './index.js';

export interface RuntimeOptions { nativeBin: string; provider?: AgentProvider; model?: string; effort?: 'low' | 'medium' | 'high'; auditFile?: string | null; approvalTimeoutMs?: number; askBeforeSensitive?: () => boolean }

/** Composition root: one object that owns every subsystem. Used by the desktop app and the headless CLI. */
export async function createRuntime(o: RuntimeOptions) {
  const events = new Emitter<DevxEvent>();
  const ctl = new ComputerController(new NativeBridge(o.nativeBin));
  const approvals = new ApprovalBroker(events, o.approvalTimeoutMs);
  const overlay = new OverlayEngine(events);
  const audit = new AuditLog(o.auditFile === undefined ? join(homedir(), '.visionsky', 'audit.jsonl') : o.auditFile);
  let orch!: Orchestrator;
  const executor = new ActionExecutor({ ctl, events, approvals, audit, overlay,
    getToken: () => orch.token, isYielded: () => orch.yielded, setWaitingApproval: on => orch.hooks().setWaitingApproval(on), askBeforeSensitive: o.askBeforeSensitive });
  const host = new ToolHost(executor); await host.start();
  const provider = o.provider ?? new ClaudeCodeProvider();   // model goes through connect(), so Settings can change it later
  orch = new Orchestrator(provider, ctl, approvals, executor);
  orch.events.on(e => events.emit(e));
  await provider.connect({ toolHostUrl: host.url, toolHostToken: host.token, systemPrompt: SYSTEM_PROMPT, model: o.model, effort: o.effort });
  return { events, ctl, approvals, overlay, executor, host, provider, orch,
    async shutdown() { await orch.emergencyStop().catch(() => {}); await provider.disconnect(); await host.stop(); ctl.close(); } };
}
export type Runtime = Awaited<ReturnType<typeof createRuntime>>;
