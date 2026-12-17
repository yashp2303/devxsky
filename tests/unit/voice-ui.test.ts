import { describe, it, expect } from 'vitest';
import { tailText, routeLabel, classifyVoiceError, issueFromStatus, restartDelay, isPermissionIssue, DispatchGuard, PillFeed, PANE_URLS } from '../../apps/desktop/src/voice-ui';
import { isMuteCommand } from '../../apps/desktop/src/voice-ui';
import { Schemas } from '../../apps/desktop/src/shared/ipc';

describe('tailText', () => {
  it('keeps short text, trims long text to ~40 chars at a word boundary', () => {
    expect(tailText('open gmail')).toBe('open gmail');
    const t = tailText('please open the calendar and then create a new meeting with the design team tomorrow');
    expect(t.startsWith('…')).toBe(true); expect(t.length).toBeLessThanOrEqual(41);
    expect(t.endsWith('design team tomorrow')).toBe(true);
  });
});
describe('routeLabel', () => {
  it('fast path → present tense, model → Thinking…', () => {
    expect(routeLabel('Opened Gmail')).toBe('Opening Gmail');
    expect(routeLabel('Scrolled down')).toBe('Scrolling down');
    expect(routeLabel('Something else')).toBe('Something else');
    expect(routeLabel(null)).toBe('Thinking…');
  });
});
describe('classifyVoiceError', () => {
  it('maps helper messages to the right Settings pane', () => {
    const sp = classifyVoiceError('Speech Recognition permission not granted (System Settings → Privacy & Security → Speech Recognition)');
    expect(sp).toMatchObject({ kind: 'speech', pane: 'speech' }); expect(PANE_URLS.speech).toContain('Privacy_SpeechRecognition');
    const mic = classifyVoiceError('Microphone permission not granted (System Settings → Privacy & Security → Microphone)');
    expect(mic).toMatchObject({ kind: 'microphone', pane: 'microphone' }); expect(PANE_URLS.microphone).toContain('Privacy_Microphone');
    expect(classifyVoiceError('speech recognizer unavailable').pane).toBeUndefined();
    expect(classifyVoiceError('spawn ENOENT').kind).toBe('other');
  });
  it('issueFromStatus covers denied / notDetermined', () => {
    expect(issueFromStatus({ microphone: 'authorized', speech: 'authorized' })).toBeNull();
    expect(issueFromStatus({ microphone: 'authorized', speech: 'notDetermined' })?.pane).toBe('speech');
    expect(issueFromStatus({ microphone: 'denied', speech: 'authorized' })?.pane).toBe('microphone');
    expect(isPermissionIssue(classifyVoiceError('Microphone permission not granted'))).toBe(true);
    expect(isPermissionIssue(classifyVoiceError('audio engine: x'))).toBe(false);
  });
});
describe('restartDelay', () => {
  it('0.5s → 5s backoff, gives up after 5', () => {
    expect([0, 1, 2, 3, 4].map(a => restartDelay(a))).toEqual([500, 1000, 2000, 4000, 5000]);
    expect(restartDelay(5)).toBeNull();
  });
});
describe('DispatchGuard', () => {
  it('blocks the same utterance twice within the window, allows it later or when different', () => {
    const g = new DispatchGuard(1000);
    expect(g.allow('Open Gmail', 0)).toBe(true);
    expect(g.allow('open gmail.', 400)).toBe(false);
    expect(g.allow('open calendar', 500)).toBe(true);
    expect(g.allow('open calendar', 2000)).toBe(true);
    expect(g.allow('  ', 3000)).toBe(false);
  });
});
describe('PillFeed', () => {
  const mk = (perSec = 30) => {
    const timers: Array<() => void> = []; const out: any[] = [];
    const feed = new PillFeed(s => out.push(s), perSec, { set: fn => { timers.push(fn); return timers.length; }, clear: () => {} });
    return { feed, out, fire: () => { const t = timers.splice(0); t.forEach(f => f()); } };
  };
  it('coalesces bursts into one message per tick, latest partial and peak level win', () => {
    const { feed, out, fire } = mk();
    for (let i = 0; i < 100; i++) { feed.pushLevel(i / 100); feed.pushPartial(`word ${i}`); }
    expect(out).toHaveLength(0); fire();
    expect(out).toEqual([{ level: 0.99, partial: 'word 99' }]);
    fire(); expect(out).toHaveLength(1);
  });
  it('dropPartial discards a stale partial; ≤30 msgs/s with real timers', async () => {
    const { feed, out, fire } = mk(); feed.pushPartial('x'); feed.dropPartial(); fire(); expect(out).toHaveLength(0);
    const real: any[] = []; const f = new PillFeed(s => real.push(s), 30); const t0 = Date.now();
    while (Date.now() - t0 < 500) { f.pushLevel(0.1); await new Promise(r => setImmediate(r)); }
    f.dispose(); expect(real.length).toBeLessThanOrEqual(16); expect(real.length).toBeGreaterThan(5);
  });
});
describe('IPC schemas are strict', () => {
  it('rejects extra keys and bad panes', () => {
    expect(() => Schemas.openPane.parse({ pane: 'speech' })).not.toThrow();
    expect(() => Schemas.openPane.parse({ pane: 'screen' })).toThrow();
    expect(() => Schemas.openPane.parse({ pane: 'speech', url: 'x' })).toThrow();
    expect(() => Schemas.submit.parse({ text: 'hi', extra: 1 })).toThrow();
    expect(() => Schemas.permKind.parse({ kind: 'speech', x: 1 })).toThrow();
  });
});

describe('spoken mute', () => {
  it.each(['mute', 'Mute.', 'okay mute', 'mute the mic', 'mute microphone', 'stop listening', 'Stop listening please'])('"%s" mutes', t => expect(isMuteCommand(t)).toBe(true));
  it.each(['mute the video', 'mute slack notifications', 'unmute', 'stop', 'open gmail'])('"%s" does not', t => expect(isMuteCommand(t)).toBe(false));
});

import { matchWake, isSleepCommand } from '../../apps/desktop/src/voice-ui';
describe('wake word', () => {
  it('wakes on the greeting + name, with the recognizer\'s spellings', () => {
    for (const t of ['Hey Yash', 'hey yash.', 'Hi Yash', 'Hey, Yash!', 'Okay Yash', 'hey yesh', 'Hey Yaash', 'hay yash', 'Play Yash', 'Hey, you, Yash', 'Hey, yes'])
      expect(matchWake(t, 'Yash'), t).toEqual({ rest: '' });
  });
  it('wakes on the name alone as the whole utterance, never on "yes" alone', () => {
    expect(matchWake('Yash', 'Yash')).toEqual({ rest: '' });
    expect(matchWake('Yash.', 'Yash')).toEqual({ rest: '' });
    expect(matchWake('Yes', 'Yash')).toBeNull();
  });
  it('passes the rest of the sentence on as the command', () => {
    expect(matchWake('Hey Yash open Slack', 'Yash')).toEqual({ rest: 'open slack' });
    expect(matchWake('hey yash, what is 12 times 7?', 'Yash')).toEqual({ rest: 'what is 12 times 7' });
    expect(matchWake('um hey yash new tab', 'Yash')).toEqual({ rest: 'new tab' });
    expect(matchWake('Hey, you Yash open Slack', 'Yash')).toEqual({ rest: 'open slack' });   // real recognizer output
  });
  it('never wakes on a sentence that only mentions the name', () => {
    for (const t of ['send this to Yash', 'tell Yash I am late', 'hey', 'hey there', 'yes', 'Yes.', 'yes please', 'they ashed it'])
      expect(matchWake(t, 'Yash'), t).toBeNull();
  });
  it('works for another name, matched as typed', () => {
    expect(matchWake('Hey Nova open notes', 'Nova')).toEqual({ rest: 'open notes' });
    expect(matchWake('hey yash', 'Nova')).toBeNull();
    expect(matchWake('hey yash', '')).toBeNull();
  });
  it('closes on bye/goodbye/thanks + name, whole utterance only', () => {
    for (const t of ['Bye Yash', 'goodbye yash.', 'bye bye yash', 'Thanks Yash', "that's all yash", 'close yash', 'ok bye yash', 'By Yash', 'bye yesh', 'thanks yaash'])
      expect(isSleepCommand(t, 'Yash'), t).toBe(true);
    for (const t of ['bye', 'close the window', 'say bye to Yash on Slack', 'thanks', 'close yash window', 'Yash', 'play music'])
      expect(isSleepCommand(t, 'Yash'), t).toBe(false);
  });
});

describe('wake word in Hindi', () => {
  it('wakes on हे यश / यश, with the command passed on', () => {
    expect(matchWake('हे यश', 'Yash')).toEqual({ rest: '' });
    expect(matchWake('यश।', 'Yash')).toEqual({ rest: '' });
    expect(matchWake('हाय यश, कैलकुलेटर खोलो', 'Yash')).toEqual({ rest: 'कैलकुलेटर खोलो' });
    expect(matchWake('यश को मैसेज भेजो', 'Yash')).toBeNull();   // only mentions the name
  });
  it('closes on बाय यश / धन्यवाद यश', () => {
    expect(isSleepCommand('बाय यश', 'Yash')).toBe(true);
    expect(isSleepCommand('धन्यवाद यश।', 'Yash')).toBe(true);
    expect(isSleepCommand('बाय', 'Yash')).toBe(false);
  });
});

describe('wake word "Vision" (the default)', () => {
  it('wakes on what the recognizer produced for "Hey Vision"', () => {
    for (const t of ['Hey Vision', 'Play Vision', 'hey vision.', 'Vision', 'Hi Vision', 'हे विज़न'])
      expect(matchWake(t, 'Vision'), t).toEqual({ rest: '' });
    expect(matchWake('Hey Vision open Slack', 'Vision')).toEqual({ rest: 'open slack' });
    expect(matchWake('Play Vision open Slack', 'Vision')).toEqual({ rest: 'open slack' });
  });
  it('never wakes on ordinary sentences with the word "vision"', () => {
    for (const t of ['my vision is blurry', 'computer vision', 'the vision pro', 'hey there']) expect(matchWake(t, 'Vision'), t).toBeNull();
  });
  it('closes on "Bye Vision" and its measured mishearing "My vision"', () => {
    for (const t of ['Bye Vision', 'My vision', 'goodbye vision.', 'thanks vision']) expect(isSleepCommand(t, 'Vision'), t).toBe(true);
    for (const t of ['my vision is blurry', 'bye', 'vision']) expect(isSleepCommand(t, 'Vision'), t).toBe(false);
  });
});
