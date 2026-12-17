// Headless VisionSky: `npx tsx scripts/visionsky-cli.ts "open Calculator and compute 12*7"`
import { createInterface } from 'node:readline';
import { createRuntime } from '../packages/mcp-server/src/runtime.ts';
const task = process.argv.slice(2).join(' '); if (!task) { console.error('usage: visionsky-cli "<task>"'); process.exit(2); }
const rt = await createRuntime({ nativeBin: new URL('../.build/devx-native', import.meta.url).pathname });
rt.ctl.native.events.on(e => { if (e.event === "takeover") console.log("[native-takeover]", JSON.stringify(e)); });
const rl = createInterface({ input: process.stdin, output: process.stdout });
const t0 = Date.now(); let firstAction = 0;
rt.events.on(e => {
  if (e.t === 'state') console.log(`[state] ${e.state}${e.detail ? ' — ' + e.detail : ''}`);
  if (e.t === 'assistant_text' && e.final) console.log(`[claude] ${e.text}`);
  if (e.t === 'action' && e.phase === 'start') { if (!firstAction) firstAction = Date.now() - t0; console.log(`[action] ${e.action.kind} ${JSON.stringify(e.action.args)}`); }
  if (e.t === 'action' && e.phase === 'denied') console.log(`[denied] ${e.error}`);
  if (e.t === 'approval_request') rl.question(`\n⚠ APPROVE? ${e.reason}\n   ${JSON.stringify(e.action)}\n   [y/N] `, a => rt.approvals.resolve(e.id, /^y/i.test(a)));
  if (e.t === 'takeover') console.log(`[takeover] user ${e.kind} — agent yielded`);
  if (e.t === 'estop') console.log('[ESTOP]');
});
process.on('SIGINT', async () => { await rt.orch.emergencyStop('shortcut'); await rt.shutdown(); process.exit(130); });
await rt.orch.submit(task);
await new Promise<void>(res => { const t = setInterval(() => { if (['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'].includes(rt.orch.state)) { clearInterval(t); res(); } }, 100); });
console.log(`[done] ${rt.orch.state} in ${((Date.now() - t0) / 1000).toFixed(1)}s, first action at ${firstAction}ms`);
await rt.shutdown(); rl.close(); process.exit(rt.orch.state === 'COMPLETED' ? 0 : 1);
