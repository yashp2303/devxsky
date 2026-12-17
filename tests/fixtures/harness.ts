import { Emitter, DevxEvent } from '@visionsky/shared';
import { ApprovalBroker, AuditLog } from '@visionsky/safety';
import { ComputerController, type NativeTransport } from '@visionsky/computer-control';
import { OverlayEngine } from '@visionsky/overlay-engine';
import { ActionExecutor, Orchestrator, toRequest } from '@visionsky/agent-orchestrator';
import { MockProvider, type MockScript } from '@visionsky/ai-providers';
import { FakeNative } from './fake-native';

export function build(script: MockScript, opts: { native?: FakeNative; approvalMs?: number; settleMs?: number; audit?: string | null; askBeforeSensitive?: () => boolean } = {}) {
  const native = opts.native ?? new FakeNative();
  const ctl = new ComputerController(native as NativeTransport);
  const events = new Emitter<DevxEvent>();
  const log: DevxEvent[] = []; events.on(e => log.push(e));
  const approvals = new ApprovalBroker(events, opts.approvalMs ?? 500);
  const overlay = new OverlayEngine(events, 0);
  let orch!: Orchestrator;
  const exec = new ActionExecutor({ ctl, events, approvals, audit: new AuditLog(opts.audit ?? null), overlay, settleMs: opts.settleMs ?? 5,
    getToken: () => orch.token, isYielded: () => orch.yielded, setWaitingApproval: on => orch.hooks().setWaitingApproval(on), askBeforeSensitive: opts.askBeforeSensitive });
  const provider = new MockProvider(script, (n, i) => exec.run(toRequest(n, i)));
  orch = new Orchestrator(provider, ctl, approvals, exec);
  orch.events.on(e => events.emit(e));
  return { native, ctl, events, log, approvals, overlay, exec, provider, orch, states: () => log.filter(e => e.t === 'state').map(e => (e as any).state as string) };
}
export const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout waiting for condition'); await new Promise(r => setTimeout(r, 10)); } };
