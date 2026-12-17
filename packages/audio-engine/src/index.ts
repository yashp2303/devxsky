import { spawn, ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Emitter } from '@visionsky/shared';

export type VoiceEvent =
  | { t: 'ready' } | { t: 'level'; rms: number }
  | { t: 'partial'; text: string } | { t: 'final'; text: string }
  | { t: 'error'; message: string } | { t: 'ended' };

export type Spawner = () => ChildProcess;

/** Wake/turn handling: on-device STT turns (one `final` per utterance, ended by a pause), plus barge-in hooks. */
export class VoiceEngine {
  readonly events = new Emitter<VoiceEvent>();
  private proc: ChildProcess | null = null;
  constructor(private spawnHelper: Spawner) {}
  get listening() { return this.proc !== null; }
  start() {
    if (this.proc) return;
    const p = this.spawnHelper(); this.proc = p;
    createInterface({ input: p.stdout! }).on('line', l => {
      let m: any; try { m = JSON.parse(l); } catch { return; }
      switch (m.event) {
        case 'ready': this.events.emit({ t: 'ready' }); break;
        case 'level': this.events.emit({ t: 'level', rms: m.rms }); break;
        case 'partial': this.events.emit({ t: 'partial', text: m.text }); break;
        case 'final': if (String(m.text).trim()) this.events.emit({ t: 'final', text: String(m.text).trim() }); break;
        case 'error': this.events.emit({ t: 'error', message: m.message }); break;
      }
    });
    p.on('exit', () => { if (this.proc === p) { this.proc = null; this.events.emit({ t: 'ended' }); } });
    p.on('error', e => { this.proc = null; this.events.emit({ t: 'error', message: e.message }); });
  }
  stop() { const p = this.proc; this.proc = null; if (p) { try { p.stdin?.write('stop\n'); } catch { /* */ } setTimeout(() => p.kill(), 300).unref(); } }
}
export const nativeVoiceSpawner = (bin: string): Spawner => () => spawn(bin, ['listen'], { stdio: ['pipe', 'pipe', 'ignore'] });

/** Spoken replies via macOS `say`; interruptible (barge-in / Stop). */
export class Speaker {
  private p: ChildProcess | null = null;
  enabled = false;
  speak(text: string) { if (!this.enabled || !text.trim()) return; this.stop(); this.p = spawn('/usr/bin/say', ['--', text.slice(0, 600)], { stdio: 'ignore' }); this.p.on('exit', () => { this.p = null; }); }
  stop() { this.p?.kill('SIGTERM'); this.p = null; }
  get speaking() { return this.p !== null; }
}

/**
 * "Act while the user is still speaking" (Skydive: the first step often starts before you finish).
 * Partial transcripts that stay stable for `stableMs` are dispatched early:
 *   - instant commands (fast path) as soon as they are stable,
 *   - model tasks once they have >= minWords words.
 * When the final transcript arrives and says MORE than what was dispatched, the remainder is sent as a steering update.
 * A stop/cancel word in a partial fires immediately (no waiting for the pause).
 */
export interface RouterHandlers { dispatch(text: string, early: boolean): void; update(full: string, sent: string): void; stop(): void }
export interface RouterOptions { stableMs: number; minWords: number; isFast(t: string): boolean; isStop(t: string): boolean; enabled: boolean;
  /** Model (Claude) tasks only start before the final after this long a pause (default 1200 ms). */
  modelStableMs?: number }
/** A fragment that ends like this is clearly unfinished ("I want to send", "open the", "message to"). */
const DANGLING = /\b(?:to|the|a|an|and|or|but|for|with|in|on|at|of|my|you|your|his|her|their|our|this|that|these|those|from|into|about|send|tell|ask|write|message|email|open|find|search|play|type|show|give|make|want|need|please|can|could|would|will|is|are|i|i'm|im|like|um|uh|so|then|if|when|which|who)$/i;
export const looksUnfinished = (text: string): boolean => DANGLING.test(text.trim().replace(/[,;:\s]+$/, ''));
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
/**
 * A stop word in a PARTIAL only counts when the utterance is short and leads with it ("stop", "okay stop", "no cancel that").
 * "find the bus stop near me" / "stop the music in spotify" are ordinary commands, never an emergency stop.
 */
const LEADING_STOP = /^(?:(?:ok|okay|no|hey|um|uh|please|devx|dev x|computer)\s+)*(?:stop|cancel|abort|halt|enough|never ?mind|forget it)\b/;
export const isPartialStop = (text: string, isStop: (t: string) => boolean): boolean => {
  const n = norm(text); return n.split(' ').length <= 4 && LEADING_STOP.test(n) && isStop(text);
};
/**
 * Clauses joined by "and / then / aur / phir / और / ," — `closed` means another clause (or a trailing connector)
 * follows, so the user has finished saying that step even though the sentence goes on.
 */
const CONNECT = /(?:\s*,?\s+(?:and then|and|then|after that|aur phir|aur fir|aur|phir|fir|uske baad|uske bad|और फिर|और|फिर|उसके बाद)(?=\s|$)\s*|\s*,\s*)/giu;
export function clauses(text: string): Array<{ text: string; start: number; closed: boolean }> {
  const out: Array<{ text: string; start: number; closed: boolean }> = []; let last = 0;
  for (const m of text.matchAll(CONNECT)) { out.push({ text: text.slice(last, m.index).trim(), start: last, closed: true }); last = m.index! + m[0].length; }
  out.push({ text: text.slice(last).trim(), start: last, closed: false });
  return out.filter(c => c.text);
}
/** Search / type / play take free text that may itself contain "and" ("tom and jerry"): never cut those early. */
const OPEN_ENDED = /^(?:\S+ )?(search|google|youtube|play|type|look up|find)\b/i;
const OPEN_ENDED_EXCEPT = /^(open|go to|launch|visit|show me|take me to)\b/i;
export class UtteranceRouter {
  private timer: NodeJS.Timeout | null = null; private sent: string | null = null; private sentAt = 0; private stopped = false;
  /** Instant steps already run from this utterance, in order ("WhatsApp open karo"). */
  private done: string[] = [];
  /** Forget any in-flight utterance (new voice session, session end, helper restart). */
  reset() { this.clear(); this.sent = null; this.stopped = false; this.done = []; }
  private instant(t: string) { return this.o.isFast(t) && !(OPEN_ENDED.test(t.trim()) && !OPEN_ENDED_EXCEPT.test(t.trim())); }
  private fire(t: string, early: boolean) { this.done.push(t); this.sentAt = Date.now(); this.h.dispatch(t, early); }
  constructor(private o: RouterOptions, private h: RouterHandlers) {}
  partial(text: string) {
    if ((this.sent !== null || this.done.length > 0) && Date.now() - this.sentAt > 12_000) this.reset();   // a final never arrived (mic closed mid-utterance)
    if (this.stopped) return;
    if (isPartialStop(text, this.o.isStop)) { this.stopped = true; this.clear(); this.h.stop(); return; }
    if (!this.o.enabled || this.sent !== null) return;
    this.clear();
    // Step by step: an instant step the user has finished saying ("WhatsApp open karo aur …") runs right now, while
    // they keep talking. Whole-sentence instant commands (incl. searches containing "and") are handled below.
    const parts = clauses(text);
    if (!this.o.isFast(text) || this.done.length > 0)
      while (this.done.length < parts.length && parts[this.done.length]!.closed && this.instant(parts[this.done.length]!.text)) this.fire(parts[this.done.length]!.text, true);
    if (this.done.length > 0) {
      const next = parts[this.done.length]; if (!next) return;
      const rest = text.slice(next.start).trim();
      if (this.instant(rest)) this.timer = setTimeout(() => { this.timer = null; if (!this.stopped) this.fire(rest, true); }, Math.min(this.o.stableMs, 150));
      return;                                                   // a Claude step after instant ones waits for the whole sentence
    }
    const words = norm(text).split(' ').filter(Boolean).length;
    const fast = this.o.isFast(text);
    if (!fast && words < this.o.minWords) return;
    // open-ended commands (search/type ...) may still be growing → wait as long as for model tasks
    const openEnded = /^(?:\S+ )?(search|google|youtube|play|type|look up|find)\b/i.test(text.trim()) && !/^(open|go to|launch|visit|show me|take me to)\b/i.test(text.trim());   // "open youtube" is complete; "youtube lofi" may still grow
    // Claude tasks: a hesitation is not the end of the instruction. Starting early on a fragment ("I want to send") makes
    // Claude answer the fragment, and the rest arrives only as a correction. Wait for the final unless the pause is long
    // and the fragment reads as complete.
    if (!fast && looksUnfinished(text)) return;
    const delay = fast ? (openEnded ? this.o.stableMs : Math.min(this.o.stableMs, 150)) : (this.o.modelStableMs ?? 1200);
    this.timer = setTimeout(() => { this.timer = null; if (this.sent === null && !this.stopped) {
      if (fast && parts.length === 1) { this.fire(text, true); return; }     // an instant first step: later clauses can follow
      this.sent = text; this.sentAt = Date.now(); this.h.dispatch(text, true); } }, delay);
  }
  final(text: string) {
    this.clear();
    const sent = this.sent, stopped = this.stopped, done = this.done; this.sent = null; this.stopped = false; this.done = [];
    if (stopped) return;
    if (this.o.isStop(text)) { this.h.stop(); return; }
    const parts = clauses(text);
    if (done.length > 0) {
      // the final transcript must still start with the steps already run; if the recognizer re-heard them, steer instead
      if (!done.every((d, i) => parts[i] && norm(parts[i]!.text) === norm(d))) { if (norm(text) !== norm(done.join(' '))) this.h.update(text, done.join(' and ')); return; }
    } else if (sent === null && !this.o.isFast(text)) {
      while (done.length < parts.length && parts[done.length]!.closed && this.instant(parts[done.length]!.text)) { done.push(parts[done.length]!.text); this.h.dispatch(done[done.length - 1]!, false); }
    }
    if (done.length > 0) {
      const next = parts[done.length]; if (!next) return;
      const rest = text.slice(next.start).trim();
      this.h.dispatch(this.instant(rest) ? rest : `(Already done: ${done.join('; ')}.) ${rest}`, false); return;
    }
    if (sent === null) { this.h.dispatch(text, false); return; }
    const a = norm(sent), b = norm(text);
    if (b === a || a.startsWith(b)) return;                     // nothing new was said
    this.h.update(text, sent);
  }
  private clear() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }
}
