// Scripted stand-in for devx-voice (same JSON-lines protocol). Idles like a live mic and plays utterance scripts
// dropped into $DEVX_VOICE_SCRIPT (default /tmp/devx-voice-script.json): [{ "words": "...", "wordMs": 90, "pauseMs": 700 }]
import { existsSync, readFileSync, rmSync } from 'node:fs';
const say = o => console.log(JSON.stringify(o));
const file = process.env.DEVX_VOICE_SCRIPT ?? '/tmp/devx-voice-script.json';
say({ event: 'ready' });
const lv = setInterval(() => say({ event: 'level', rms: 0.002 + Math.random() * 0.006 }), 60);
let busy = false;
setInterval(() => {
  if (busy || !existsSync(file)) return;
  let items; try { items = JSON.parse(readFileSync(file, 'utf8')); } catch { return; } rmSync(file, { force: true }); busy = true;
  (async () => {
    for (const it of items) {
      // it.words, or it.parts (spoken with a hesitation of it.hesitateMs between parts — no final in between)
      const parts = it.parts ?? [it.words]; let said = [];
      for (const [pi, part] of parts.entries()) {
        for (const w of part.split(' ')) { said.push(w); say({ event: 'level', rms: 0.04 + Math.random() * 0.04 }); say({ event: 'partial', text: said.join(' ') }); await new Promise(r => setTimeout(r, it.wordMs ?? 90)); }
        if (pi < parts.length - 1) await new Promise(r => setTimeout(r, it.hesitateMs ?? 600));
      }
      say({ event: 'level', rms: 0.003 }); await new Promise(r => setTimeout(r, it.pauseMs ?? 700));
      say({ event: 'final', text: said.join(' ') });
    }
    busy = false;
  })();
}, 50);
process.stdin.on('data', d => { if (String(d).startsWith('stop')) { clearInterval(lv); process.exit(0); } });
