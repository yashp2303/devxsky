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
  (document.getElementById('mrow') as HTMLElement).style.display = p.claude ? 'block' : 'none';   // pick the model once Claude is connected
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

// ---- "Allow all": one click walks through every permission in order ----
// macOS never lets an app switch its own privacy toggles on, so each step shows the system prompt (or opens the exact
// Settings page) and waits until the user turns that switch on, then moves to the next one by itself.
type Kind = 'microphone' | 'speech' | 'accessibility' | 'screen';
const LABEL: Record<Kind, string> = { microphone: 'Microphone', speech: 'Speech Recognition', accessibility: 'Accessibility', screen: 'Screen Recording' };
const granted = (p: PermStatus, k: Kind) => k === 'screen' ? p.screen : k === 'accessibility' ? p.accessibility : (p as any)[k] === 'authorized';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const allBtn = document.getElementById('all') as HTMLButtonElement;
const stepEl = document.getElementById('step')!;
let running = false;
async function waitFor(k: Kind, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end;) { const p = await devx.getPermissions(); paint(p); if (granted(p, k)) return true; await sleep(800); }
  return false;
}
allBtn.onclick = async () => {
  if (running) return; running = true; allBtn.disabled = true;
  const skipped: Kind[] = [];
  try {
    for (const k of ['microphone', 'speech', 'accessibility', 'screen'] as Kind[]) {
      if (granted(await devx.getPermissions(), k)) continue;
      stepEl.textContent = k === 'accessibility' || k === 'screen'
        ? `${LABEL[k]}: in the Settings page that opened, turn on "devx-native" (VisionSky's helper).`
        : `${LABEL[k]}: click Allow in the macOS prompt.`;
      pending.add(k); try { paint(await devx.requestPermission(k)); } finally { pending.delete(k); }
      if (k === 'screen' && !(await waitFor(k, 4000))) {
        // A Screen Recording grant only takes effect in a new process: wait for the switch, then relaunch.
        stepEl.textContent = 'Screen Recording: turn on "devx-native", then click "Restart VisionSky" (macOS needs a restart for this one).';
        allBtn.textContent = 'Restart VisionSky'; allBtn.disabled = false;
        allBtn.onclick = () => { void devx.relaunch(); };
        return;
      }
      if (!(await waitFor(k, 120_000))) skipped.push(k);
    }
    const p = await devx.getPermissions(); paint(p);
    if (p.screen && p.accessibility && p.claude) { stepEl.textContent = 'All set. Starting VisionSky…'; await sleep(600); void devx.finishOnboarding(); }
    else stepEl.textContent = skipped.length ? `Still off: ${skipped.map(k => LABEL[k]).join(', ')}. Click Allow all to try again.` : (!p.claude ? 'Install Claude Code and sign in (`claude`), then click Start.' : '');
  } finally { if (allBtn.textContent === 'Allow all') { allBtn.disabled = false; running = false; } }
};

// ---- model picker (same setting as Settings → Model; changing it reconnects Claude Code) ----
const modelSel = document.getElementById('model') as HTMLSelectElement;
void devx.getSettings().then(st => { modelSel.value = st.model; });
modelSel.addEventListener('change', () => { void devx.setSettings({ model: modelSel.value as 'default' | 'sonnet' | 'opus' | 'haiku' | 'fable' }); });
