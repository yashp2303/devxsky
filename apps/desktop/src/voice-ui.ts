/** Pure, unit-tested helpers for the voice UX (no Electron imports). */

export type Pane = 'speech' | 'microphone';
export const PANE_URLS: Record<Pane, string> = {
  speech: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
};

/** Last `n` characters of a live transcript, cut at a word boundary, with a leading ellipsis when trimmed. */
export function tailText(text: string, n = 40): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(-n), sp = cut.indexOf(' ');
  return '…' + (sp > 0 && sp < n - 8 ? cut.slice(sp + 1) : cut);
}

/** "Opened Gmail" → "Opening Gmail"; any other fast-path summary is shown as given. */
export function routeLabel(fastSay: string | null | undefined): string {
  if (!fastSay) return 'Thinking…';
  const m = fastSay.match(/^(Opened|Pressed|Scrolled|Clicked|Typed|Switched to|Went to)\b(.*)$/);
  if (!m) return fastSay;
  const ing: Record<string, string> = { Opened: 'Opening', Pressed: 'Pressing', Scrolled: 'Scrolling', Clicked: 'Clicking', Typed: 'Typing', 'Switched to': 'Switching to', 'Went to': 'Going to' };
  return `${ing[m[1]!]}${m[2]}`;
}

export interface VoiceIssue { kind: 'speech' | 'microphone' | 'unavailable' | 'died' | 'other'; text: string; pane?: Pane }

/** Turn a raw helper error / permission status into a short, actionable message. */
export function classifyVoiceError(message: string): VoiceIssue {
  const m = message.toLowerCase();
  if (/speech recognition/.test(m) && /(not granted|denied|not authori[sz]ed|restricted|not determined)/.test(m))
    return { kind: 'speech', text: 'Speech Recognition is off — click to allow', pane: 'speech' };
  if (/microphone/.test(m) && /(not granted|denied|not authori[sz]ed|restricted|not determined)/.test(m))
    return { kind: 'microphone', text: 'Microphone is off — click to allow', pane: 'microphone' };
  if (/unavailable/.test(m)) return { kind: 'unavailable', text: 'Speech recognizer unavailable — you can type instead' };
  if (/audio engine/.test(m)) return { kind: 'other', text: 'Mic could not start — check your input device', pane: 'microphone' };
  return { kind: 'other', text: message.slice(0, 100) };
}

export function issueFromStatus(p: { microphone: string; speech: string }): VoiceIssue | null {
  if (p.speech !== 'authorized') return classifyVoiceError(`Speech Recognition permission ${p.speech === 'notDetermined' ? 'not determined' : 'denied'}`);
  if (p.microphone !== 'authorized') return classifyVoiceError(`Microphone permission ${p.microphone === 'notDetermined' ? 'not determined' : 'denied'}`);
  return null;
}

/** Backoff for unexpected helper deaths: 0.5s doubling to 5s, at most `max` consecutive tries. null = give up. */
export function restartDelay(attempt: number, max = 5): number | null {
  if (attempt >= max) return null;
  return Math.min(5000, 500 * 2 ** attempt);
}

/** Permission problems will not fix themselves — never auto-restart on them. */
export const isPermissionIssue = (i: VoiceIssue | null) => !!i && (i.kind === 'speech' || i.kind === 'microphone');

/** Suppress the same utterance being dispatched twice (partial then final, or a helper replay). */
export class DispatchGuard {
  private last = ''; private at = 0;
  constructor(private windowMs = 2500) {}
  private static norm(t: string) { return t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim(); }
  allow(text: string, now = Date.now()): boolean {
    const n = DispatchGuard.norm(text);
    if (!n) return false;
    if (n === this.last && now - this.at < this.windowMs) return false;
    this.last = n; this.at = now; return true;
  }
  reset() { this.last = ''; this.at = 0; }
}

/**
 * Coalesces high-rate voice events (mic level, partials) so the pill gets ≤ `perSec` messages/s.
 * Latest value wins; `flush` receives the merged snapshot. Timers are injectable for tests.
 */
export class PillFeed {
  private level: number | null = null; private partial: string | null = null; private timer: unknown = null;
  constructor(private flush: (s: { level?: number; partial?: string }) => void, private perSec = 30,
    private sched: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void } = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as NodeJS.Timeout) }) {}
  pushLevel(rms: number) { this.level = Math.max(this.level ?? 0, rms); this.arm(); }
  pushPartial(text: string) { this.partial = text; this.arm(); }
  /** Drop a pending partial (an utterance finished) without sending it. */
  dropPartial() { this.partial = null; }
  private arm() { if (this.timer === null) this.timer = this.sched.set(() => this.run(), Math.ceil(1000 / this.perSec)); }
  private run() {
    this.timer = null;
    const s: { level?: number; partial?: string } = {};
    if (this.level !== null) s.level = this.level;
    if (this.partial !== null) s.partial = this.partial;
    this.level = null; this.partial = null;
    if (s.level !== undefined || s.partial !== undefined) this.flush(s);
  }
  dispose() { if (this.timer !== null) this.sched.clear(this.timer); this.timer = null; this.level = this.partial = null; }
}

/** Spoken mute: short, whole-utterance only ("mute", "mute the mic", "stop listening"), never "mute the video". */
export const isMuteCommand = (t: string): boolean =>
  /^(?:(?:ok|okay|hey|please|devx|dev x)\s+)*(?:mute(?: (?:the |your )?(?:mic|microphone|yourself))?|stop listening|go quiet)(?: please)?$/i
    .test(t.trim().replace(/[.!?,]+$/g, '').replace(/\s+/g, ' '));
