import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { vi } from 'vitest';
import { VoiceEngine, Speaker, UtteranceRouter, isPartialStop, looksUnfinished } from '@visionsky/audio-engine';
import { matchFastPath, isStopCommand } from '@visionsky/agent-orchestrator';

// A fake helper that speaks the devx-voice JSON-lines protocol.
const fake = (lines: string[], exitAfter = true) => () => spawn(process.execPath, ['-e',
  `const l=${JSON.stringify(lines)};let i=0;const t=setInterval(()=>{if(i<l.length)console.log(l[i++]);else{clearInterval(t);${exitAfter ? 'process.exit(0)' : ''}}},10);process.stdin.on('data',d=>{if(String(d).startsWith('stop'))process.exit(0)})`], { stdio: ['pipe', 'pipe', 'ignore'] });
const collect = (v: VoiceEngine) => { const got: any[] = []; v.events.on(e => got.push(e)); return got; };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('VoiceEngine', () => {
  it('streams partials, emits one final per utterance, ignores empty finals', async () => {
    const v = new VoiceEngine(fake([JSON.stringify({ event: 'ready' }), JSON.stringify({ event: 'partial', text: 'open' }), JSON.stringify({ event: 'partial', text: 'open notes' }), JSON.stringify({ event: 'final', text: ' open notes ' }), JSON.stringify({ event: 'final', text: '  ' })]));
    const got = collect(v); v.start(); await wait(400);
    expect(got.filter(e => e.t === 'partial').map(e => e.text)).toEqual(['open', 'open notes']);
    expect(got.filter(e => e.t === 'final')).toEqual([{ t: 'final', text: 'open notes' }]);
    expect(got.at(-1)).toEqual({ t: 'ended' }); expect(v.listening).toBe(false);
  });
  it('surfaces permission errors from the helper', async () => {
    const v = new VoiceEngine(fake([JSON.stringify({ event: 'error', message: 'microphone not authorized' })])); const got = collect(v); v.start(); await wait(300);
    expect(got.find(e => e.t === 'error')).toMatchObject({ message: 'microphone not authorized' });
  });
  it('survives garbage lines; stop() terminates helper', async () => {
    const v = new VoiceEngine(fake(['not json', JSON.stringify({ event: 'ready' })], false)); const got = collect(v); v.start(); await wait(150);
    expect(got.some(e => e.t === 'ready')).toBe(true); v.stop(); await wait(600); expect(v.listening).toBe(false);
  });
  it('missing binary → error event, not a crash', async () => {
    const v = new VoiceEngine(() => spawn('/nonexistent/devx-voice', [], { stdio: ['pipe', 'pipe', 'ignore'] })); const got = collect(v); v.start(); await wait(200);
    expect(got.some(e => e.t === 'error')).toBe(true);
  });
it('continuous session: several utterances → several finals, process keeps running until stop()', async () => {
    const L = (o: object) => JSON.stringify(o);
    const v = new VoiceEngine(fake([L({ event: 'ready' }), L({ event: 'partial', text: 'open notes' }), L({ event: 'final', text: 'open notes' }), L({ event: 'partial', text: 'actually' }), L({ event: 'final', text: 'actually open mail' })], false));
    const got = collect(v); v.start(); await wait(300);
    expect(got.filter(e => e.t === 'final').map(e => e.text)).toEqual(['open notes', 'actually open mail']);
    expect(v.listening).toBe(true); v.stop(); await wait(600); expect(v.listening).toBe(false);
  });
});
describe('Speaker', () => {
  it('is silent when disabled; interruptible when enabled', async () => {
    const s = new Speaker(); s.speak('hello'); expect(s.speaking).toBe(false);
    s.enabled = true; s.speak('this is a long sentence to be interrupted midway'); expect(s.speaking).toBe(true); s.stop(); expect(s.speaking).toBe(false);
  });
});

// ───────── W2: router partial-stop rule + ASR variants ─────────
const mkRouter = (isStop: (t: string) => boolean = isStopCommand, stableMs = 60) => {
  const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() };
  return { h, r: new UtteranceRouter({ stableMs, modelStableMs: stableMs, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop, enabled: true }, h) };
};
const loose = (t: string) => /\b(stop|cancel)\b/i.test(t);   // a sloppy injected predicate must still be fenced by the router
describe('isPartialStop (leading + short only)', () => {
  const yes = ['stop', 'Stop.', 'stop stop', 'okay stop', 'no stop', 'cancel that', 'hey devx stop', 'um stop', 'please cancel', 'enough', 'never mind', 'abort', 'halt'];
  const no = ['find the bus stop near me', 'the bus stop', 'bus stop', 'what is a stop sign', 'stop the music in spotify and open notes', 'open notes and cancel the meeting', 'cancel my subscription to netflix please', 'I will stop by later', '', 'open gmail'];
  it.each(yes)('%j → true', t => { expect(isPartialStop(t, isStopCommand)).toBe(true); });
  it.each(no)('%j → false (even with a loose predicate)', t => { expect(isPartialStop(t, loose)).toBe(false); });
  it('respects the injected predicate', () => { expect(isPartialStop('stop', () => false)).toBe(false); });
});
describe('UtteranceRouter stop handling (W2)', () => {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  it.each(['stop', 'Stop.', 'okay stop', 'stop stop', 'cancel that'])('partial %j fires stop immediately, final is swallowed', t => {
    const { h, r } = mkRouter(); r.partial(t); expect(h.stop).toHaveBeenCalledTimes(1); r.final(t); expect(h.stop).toHaveBeenCalledTimes(1); expect(h.dispatch).not.toHaveBeenCalled();
  });
  it('"find the bus stop near me" is a normal request, not an estop (strict and loose predicates)', async () => {
    for (const p of [isStopCommand, loose]) {
      const { h, r } = mkRouter(p); r.partial('find the bus'); r.partial('find the bus stop'); r.partial('find the bus stop near me'); expect(h.stop).not.toHaveBeenCalled();
      await wait(120); expect(h.dispatch).toHaveBeenCalledWith('find the bus stop near me', true); if (p === isStopCommand) { r.final('Find the bus stop near me.'); expect(h.stop).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled(); }
    }
  });
  it('"stop the music in spotify" is not an estop', () => { const { h, r } = mkRouter(); r.partial('stop the music in spotify'); expect(h.stop).not.toHaveBeenCalled(); r.final('stop the music in spotify'); expect(h.stop).not.toHaveBeenCalled(); expect(h.dispatch).toHaveBeenCalledWith('stop the music in spotify', false); });
  it('a final-only stop (no partial) still stops', () => { const { h, r } = mkRouter(); r.final('Okay, stop.'); expect(h.stop).toHaveBeenCalledTimes(1); expect(h.dispatch).not.toHaveBeenCalled(); });
  it('after a stop the next utterance works normally', async () => {
    const { h, r } = mkRouter(); r.partial('stop'); r.final('stop'); r.partial('open calculator'); await wait(220); expect(h.dispatch).toHaveBeenCalledWith('open calculator', true);
  });
  it('stop arriving AFTER an early dispatch still fires', async () => {
    const { h, r } = mkRouter(); r.partial('open calculator'); await wait(220); expect(h.dispatch).toHaveBeenCalledTimes(1); r.partial('open calculator stop'); expect(h.stop).not.toHaveBeenCalled(); r.final('stop'); expect(h.stop).toHaveBeenCalledTimes(1);
  });
});
describe('UtteranceRouter ASR variants dispatch early as instant commands', () => {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  it.each(['Open Gmail.', 'open g mail', 'Open YouTube?', 'hey devx, could you open youtube for me?', 'new tap', 'scroll down twice', 'launch chrome', 'take me to gmail', 'um close the tab'])('%j', async t => {
    const { h, r } = mkRouter(isStopCommand, 400); r.partial(t); await wait(220); expect(h.dispatch).toHaveBeenCalledWith(t, true);   // fast: 150ms cap, not the 400ms model threshold
  });
  it.each(['open the email from John', 'write hello'])('open-ended %j waits for the model threshold (not instant)', async t => {
    const { h, r } = mkRouter(isStopCommand, 400); r.partial(t); await wait(220); expect(h.dispatch).not.toHaveBeenCalled(); r.final(t); expect(h.dispatch).toHaveBeenCalledWith(t, false);
  });
  it('final with only punctuation/case changes sends no steering update', async () => {
    const { h, r } = mkRouter(); r.partial('open gmail'); await wait(120); r.final('Open Gmail.'); expect(h.update).not.toHaveBeenCalled(); expect(h.dispatch).toHaveBeenCalledTimes(1);
  });
  it('stale early dispatch (>12 s without a final) is forgotten on the next partial', async () => {
    vi.useFakeTimers(); try {
      const { h, r } = mkRouter(); r.partial('open calculator'); vi.advanceTimersByTime(200); expect(h.dispatch).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(13_000); r.partial('open safari'); vi.advanceTimersByTime(200); expect(h.dispatch).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});

describe('Claude tasks wait for the whole sentence (live mic finding)', () => {
  const mk = () => { const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() };
    return { h, r: new UtteranceRouter({ stableMs: 60, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, enabled: true }, h) }; };
  it('a hesitation on "I want to send" never reaches Claude; the full final does, once', async () => {
    const { h, r } = mk(); r.partial('I want to send'); await new Promise(res => setTimeout(res, 1500));
    expect(h.dispatch).not.toHaveBeenCalled();
    r.final('I want to send Priya a good morning message in Slack.');
    expect(h.dispatch).toHaveBeenCalledTimes(1); expect(h.dispatch).toHaveBeenCalledWith('I want to send Priya a good morning message in Slack.', false); expect(h.update).not.toHaveBeenCalled();
  });
  it('a complete-looking Claude task starts early only after a long (1.2 s) pause', async () => {
    const { h, r } = mk(); r.partial('reply to the last email from John'); await new Promise(res => setTimeout(res, 600));
    expect(h.dispatch).not.toHaveBeenCalled(); await new Promise(res => setTimeout(res, 800));
    expect(h.dispatch).toHaveBeenCalledWith('reply to the last email from John', true);
  });
  it('instant commands still fire after ~150 ms', async () => {
    const { h, r } = mk(); r.partial('open gmail'); await new Promise(res => setTimeout(res, 120)); expect(h.dispatch).toHaveBeenCalledWith('open gmail', true);
  });
  it.each(['I want to send', 'open the', 'send a message to', 'can you', 'search for', 'tell Priya that'])('"%s" looks unfinished', t => expect(looksUnfinished(t)).toBe(true));
  it.each(['open gmail', 'reply to the last email from John', 'what is on my screen'])('"%s" looks finished', t => expect(looksUnfinished(t)).toBe(false));
});

import { clauses } from '@visionsky/audio-engine';
describe('step-by-step while speaking (instant steps fire before the sentence ends)', () => {
  const mk = () => { const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() };
    return { h, r: new UtteranceRouter({ stableMs: 60, modelStableMs: 60, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, enabled: true }, h) }; };
  it('splits on and / then / aur / phir / और / commas', () => {
    expect(clauses('WhatsApp open karo aur usme Rahul ka chat kholo').map(c => c.text)).toEqual(['WhatsApp open karo', 'usme Rahul ka chat kholo']);
    expect(clauses('open slack, then new tab and scroll down').map(c => c.text)).toEqual(['open slack', 'new tab', 'scroll down']);
    expect(clauses('व्हाट्सएप खोलो और मैसेज भेजो').map(c => c.text)).toEqual(['व्हाट्सएप खोलो', 'मैसेज भेजो']);
  });
  it('opens WhatsApp the moment "aur" follows it, then gives Claude the rest at the end', () => {
    vi.useFakeTimers(); try {
      const { h, r } = mk();
      r.partial('WhatsApp open karo');                                     // still talking: not yet (may grow)
      expect(h.dispatch).not.toHaveBeenCalled();
      r.partial('WhatsApp open karo aur');                                 // clause closed → act now, no waiting
      expect(h.dispatch).toHaveBeenCalledWith('WhatsApp open karo', true);
      r.partial('WhatsApp open karo aur usme Rahul Mehta naam wale bande ka chat open karo');
      vi.advanceTimersByTime(2000);
      expect(h.dispatch).toHaveBeenCalledTimes(1);                         // the model part waits for the whole sentence
      r.final('WhatsApp open karo aur usme Rahul Mehta naam wale bande ka chat open karo aur usme hi message karna hai');
      expect(h.dispatch).toHaveBeenCalledTimes(2);
      expect(h.dispatch.mock.calls[1]![0]).toBe('(Already done: WhatsApp open karo.) usme Rahul Mehta naam wale bande ka chat open karo aur usme hi message karna hai');
      expect(h.update).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it('runs several instant steps in order, each as soon as it is closed', () => {
    vi.useFakeTimers(); try {
      const { h, r } = mk();
      r.partial('open safari and'); r.partial('open safari and new tab then'); r.partial('open safari and new tab then scroll down');
      vi.advanceTimersByTime(200);
      expect(h.dispatch.mock.calls.map(c => c[0])).toEqual(['open safari', 'new tab', 'scroll down']);
      r.final('open safari and new tab then scroll down');
      expect(h.dispatch).toHaveBeenCalledTimes(3);                         // nothing re-sent at the end
    } finally { vi.useRealTimers(); }
  });
  it('splits a final that arrived without partials too', () => {
    const { h, r } = mk();
    r.final('open whatsapp and message Rahul saying hi');
    expect(h.dispatch.mock.calls.map(c => c[0])).toEqual(['open whatsapp', '(Already done: open whatsapp.) message Rahul saying hi']);
  });
  it('leaves a sentence that does not start with an instant step to Claude whole', () => {
    const { h, r } = mk();
    r.final('message Rahul and tell him I am late');
    expect(h.dispatch.mock.calls.map(c => c[0])).toEqual(['message Rahul and tell him I am late']);
  });
});
