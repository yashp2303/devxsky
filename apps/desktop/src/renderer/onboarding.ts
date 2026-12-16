import type { DevxApi, PermStatus } from '../shared/ipc';
declare const devx: DevxApi;
const rows = [...document.querySelectorAll<HTMLElement>('.row')];
const pending = new Set<string>();
const STATUS: Record<string, string> = { authorized: 'Allowed', denied: 'Denied — open Settings', restricted: 'Restricted — open Settings', notDetermined: 'Not asked yet', unknown: 'Checking…' };
function paint(p: PermStatus) {
  const ok: Record<string, boolean> = { screen: p.screen, accessibility: p.accessibility, microphone: p.microphone === 'authorized', speech: p.speech === 'authorized', claude: !!p.claude };
  for (const r of rows) {
    const k = r.dataset.k!; const d = r.querySelector('.dot')!; const b = r.querySelector('button');
    const raw = (p as any)[k] as string | boolean;
    const blocked = raw === 'denied' || raw === 'restricted';
    d.className = 'dot ' + (ok[k] ? 'ok' : (k === 'claude' || blocked) ? 'bad' : '');
    if (k === 'microphone' || k === 'speech') {
      let st = r.querySelector<HTMLElement>('.st');
      if (!st) { st = document.createElement('em'); st.className = 'st'; st.style.cssText = 'display:block;font-style:normal;font-size:11.5px;margin-top:2px'; r.querySelector('.tx')!.appendChild(st); }
      st.textContent = pending.has(k) ? 'Waiting for the macOS prompt…' : (STATUS[String(raw)] ?? String(raw));
      st.style.color = ok[k] ? '#6fd98b' : blocked ? '#ff9aa5' : '#8d8f97';
    }
    if (b) { b.textContent = pending.has(k) ? 'Waiting…' : ok[k] ? 'Allowed' : blocked ? 'Open Settings' : 'Allow'; (b as HTMLButtonElement).disabled = ok[k]! || pending.has(k); }
  }
  document.getElementById('cv')!.textContent = p.claude ? `Connected · ${p.claude}` : 'Not found — install Claude Code and sign in (`claude`)';
  const ready = ok.screen && ok.accessibility && ok.claude;
  (document.getElementById('go') as HTMLButtonElement).disabled = !ready;
  document.getElementById('hint')!.textContent = ready ? (ok.microphone && ok.speech ? 'All set.' : 'Voice is optional — you can type instead.') : 'Screen Recording, Accessibility and Claude Code are required.';
}
// Mic + Speech are requested through `devx-voice request` in main (shows both macOS prompts); status refreshes live while it waits.
for (const r of rows) r.querySelector('button')?.addEventListener('click', async () => {
  const k = r.dataset.k!; pending.add(k);
  if (k === 'microphone' || k === 'speech') void poll();
  try { paint(await devx.requestPermission(k as any)); } finally { pending.delete(k); void poll(); }
});
document.getElementById('go')!.onclick = () => { void devx.finishOnboarding(); };
const poll = async () => paint(await devx.getPermissions()); void poll(); setInterval(poll, 1000);
