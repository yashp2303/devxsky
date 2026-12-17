// Real Apple speech recognizer on synthetic (macOS `say`) speech — no human, no mic, no input events.
// Gated: darwin + built .build/devx-voice + Speech Recognition authorized. Audio lives under /tmp only.
import { describe, it, expect } from 'vitest';
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { matchFastPath, isStopCommand, isPauseCommand } from '@visionsky/agent-orchestrator';

const BIN = resolve(__dirname, '../../.build/devx-voice');
function authStatus(): { speech?: string; reason?: string } {
  if (process.platform !== 'darwin') return { reason: 'not macOS' };
  if (!existsSync(BIN)) return { reason: 'devx-voice not built (bash scripts/build-native.sh)' };
  const r = spawnSync(BIN, ['auth'], { encoding: 'utf8', timeout: 10_000 });
  try { const j = JSON.parse(r.stdout.trim()); return j.speech === 'authorized' ? { speech: 'authorized' } : { reason: `Speech Recognition is "${j.speech}" (run the app bundle: open .build/DevXVoice.app --args request, then click Allow)` }; }
  catch { return { reason: 'devx-voice auth gave no JSON' }; }
}
const st = authStatus();
if (!st.speech) console.warn(`[voice-real] SKIPPED: ${st.reason}`);

const COMMANDS = ['open browser', 'open gmail', 'new tab', 'open youtube', 'search youtube for lofi music', 'scroll down', 'go back', 'close tab', 'open calculator', 'stop', 'pause', 'open safari', 'type hello world', 'select all', 'copy', 'paste', 'reload', 'next tab', 'open google docs', 'what is on my screen'];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function run(bin: string, args: string[]): Promise<{ code: number | null; out: string; ms: number }> {
  return new Promise(res => { const t0 = Date.now(); let out = ''; const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'] }); p.stdout.on('data', d => out += d); p.on('close', code => res({ code, out, ms: Date.now() - t0 })); });
}

describe.skipIf(!st.speech)('real speech recognizer on synthesized commands', () => {
  it('transcribes ~20 commands with measured accuracy and latency', async () => {
    const dir = '/tmp/devx-asr'; mkdirSync(dir, { recursive: true });
    const rows: { cmd: string; got: string; ok: boolean; ms: number }[] = [];
    for (const [i, cmd] of COMMANDS.entries()) {
      const f = `${dir}/${i}.aiff`;
      expect(spawnSync('/usr/bin/say', ['-o', f, cmd]).status).toBe(0);
      const r = await run(BIN, ['file', f]);
      const finals = r.out.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.event === 'final');
      const got = finals.map(e => e.text).join(' ');
      rows.push({ cmd, got, ok: norm(got) === norm(cmd), ms: r.ms });
    }
    const exact = rows.filter(r => r.ok).length, avg = Math.round(rows.reduce((a, r) => a + r.ms, 0) / rows.length), max = Math.max(...rows.map(r => r.ms));
    console.log(rows.map(r => `${r.ok ? 'OK ' : 'XX '} ${String(r.ms).padStart(5)}ms  "${r.cmd}" -> "${r.got}"`).join('\n'));
    console.log(`[voice-real] exact ${exact}/${rows.length}, avg time-to-final ${avg}ms (includes ~1.5s file-mode silence wait), max ${max}ms`);
    // what matters to the user: does the transcript lead to the SAME action as the intended words?
    const intent = (t: string) => isStopCommand(t) ? 'stop' : isPauseCommand(t) ? 'pause' : JSON.stringify(matchFastPath(t)?.steps ?? 'model:' + t.toLowerCase().replace(/[^a-z ]/g, '').trim()).replace(/-/g, '').replace(/lo fi/g, 'lofi');
    const sameAction = rows.filter(r => intent(r.got) === intent(r.cmd));
    console.log(`[voice-real] correct ACTION ${sameAction.length}/${rows.length}` + (sameAction.length < rows.length ? `; wrong: ${rows.filter(r => !sameAction.includes(r)).map(r => `"${r.cmd}"→"${r.got}"`).join(', ')}` : ''));
    expect(sameAction.length / rows.length).toBeGreaterThanOrEqual(0.9);
    expect(rows.every(r => r.got.length > 0)).toBe(true);        // recognizer must return something for every clip
    expect(exact / rows.length).toBeGreaterThanOrEqual(0.7);     // realistic floor for TTS speech
  }, 600_000);
});
