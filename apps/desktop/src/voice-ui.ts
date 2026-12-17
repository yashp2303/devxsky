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

// ---- wake word ("Hey Vision"; the name is a setting) ----
// Apple's recognizer often bends a short name: the name itself goes into the recognizer's vocabulary, and these are the
// spellings it was seen to produce for it. Other names match as typed.
// "yes": through the Mac's own microphone, "Hey Yash" came back as "Hey, yes" (only ever after a greeting, never alone).
// "Vision": Apple's recognizer heard it cleanly in tests ("Hey Vision"; "Play Vision" is covered by GREET); the
// variants below are near-misses and the Hindi / Gujarati spellings.
const NAME_VARIANTS: Record<string, string[]> = { vision: ['visions', 'vishan', 'vishen', 'vizion', 'wision', 'विज़न', 'विजन', 'वीजन', 'વિઝન'], yash: ['yaash', 'yesh', 'yass', 'yas', 'yosh', "yash's", 'yashh', 'yes', 'यश', 'यास', 'येश', 'यश्', 'યશ'] };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const norm = (t: string) => t.toLowerCase().replace(/[.,!?;:"।॥¿¡、。，！？]/g, ' ').replace(/\s+/g, ' ').trim();
const names = (name: string) => { const n = norm(name); return n ? [n, ...(NAME_VARIANTS[n] ?? [])].map(esc).join('|') : null; };
// Greeting spellings as heard by Apple's recognizer on real speech: "Hey Yash" came back as "Play Yash" (US voice) and
// "Hey, you, Yash" (Indian-English voice).
// Hindi recognizer: "हे यश", "हाय यश", "ओके यश", "हेलो यश".
const GREET = "(?:hey|hi|hay|hai|hello|ok|okay|a|play|pay|हे|है|हाय|हेलो|हैलो|ओके|ए|अरे|નમસ્તે|હે)(?: you)?";
/** "Hey Vision" / "hey vision, open Slack" → { rest: '' | 'open slack' }; anything else → null. The greeting is required, so
 *  ordinary sentences that merely mention the name never wake it. */
export function matchWake(text: string, name: string): { rest: string } | null {
  const n = names(name); if (!n) return null;
  const t = norm(text);
  // The name alone as the whole utterance also wakes it (like "Siri"): the recognizer often clips a short "Hey".
  // "yes" is excluded here — on its own it is just "yes".
  if (new RegExp(`^(?:${n})$`).test(t) && t !== 'yes') return { rest: '' };
  const m = new RegExp(`(?:^|\\s)${GREET} (?:${n})(?: (.*))?$`).exec(t);
  return m ? { rest: (m[1] ?? '').trim() } : null;
}
/** "Bye Vision", "goodbye Vision", "thanks Vision", "that's all Vision" → close the session ("Bye Vision" is
 *  sometimes heard as "My vision"). Whole utterance only. */
export function isSleepCommand(text: string, name: string): boolean {
  const n = names(name); if (!n) return false;
  return new RegExp(`^(?:ok |okay )?(?:bye|by|buy|my|bye bye|goodbye|good bye|see you|बाय|बाय बाय|अलविदा|धन्यवाद|थैंक यू|शुक्रिया|close|thanks|thank you|that's all|that is all|go to sleep)(?: (?:${n}))$`).test(norm(text));
}
