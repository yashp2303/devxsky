import type { DevxApi, Settings } from '../shared/ipc';
declare const devx: DevxApi;
const keys = ['model', 'speed', 'actWhileSpeaking', 'cursorSpeed', 'voiceLanguage', 'wakeWord', 'wakeName', 'autoListen', 'speakReplies', 'overlayColor', 'silenceSec', 'vocabulary', 'voiceServer', 'askBeforeSensitive', 'approvalTimeoutSec'] as const;
const el = (k: string) => document.getElementById(k) as HTMLInputElement;
function fill(s: Settings) { for (const k of keys) { const e = el(k); if (e.type === 'checkbox') e.checked = s[k] as boolean; else e.value = String(s[k]); } }
void devx.getSettings().then(fill);
for (const k of keys) el(k).addEventListener('change', () => { const e = el(k); const v = e.type === 'checkbox' ? e.checked : e.type === 'number' ? Number(e.value) : e.value; void devx.setSettings({ [k]: v } as Partial<Settings>); });
devx.onEvent((e: any) => { if (e.t === 'settings') fill(e.settings); });
