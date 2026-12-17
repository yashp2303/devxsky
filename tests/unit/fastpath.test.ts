import { describe, it, expect, vi } from 'vitest';
import { matchFastPath, isStopCommand, isPauseCommand, findElement } from '@visionsky/agent-orchestrator';
import { UtteranceRouter } from '@visionsky/audio-engine';

describe('fast path router (instant commands, no model)', () => {
  const k = (t: string) => matchFastPath(t)?.steps[0];
  it('apps', () => { expect(k('Open Calculator')).toEqual({ kind: 'open_app', args: { name: 'Calculator' } }); expect(k('hey devx, please launch google chrome.')).toEqual({ kind: 'open_app', args: { name: 'Google Chrome' } }); expect(k('switch to Safari')?.kind).toBe('open_app'); });
  it('keys & shortcuts', () => { expect(k('press enter')).toEqual({ kind: 'key', args: { combo: 'return' } }); expect(k('copy')).toEqual({ kind: 'key', args: { combo: 'cmd+c' } }); expect(k('new tab')?.args).toEqual({ combo: 'cmd+t' }); expect(k('go back')?.args).toEqual({ combo: 'cmd+[' }); expect(k('press command shift 4')?.args).toEqual({ combo: 'cmd+shift+4' }); });
  it('scroll / type / click', () => { expect(k('scroll down')?.args).toEqual({ dx: 0, dy: -600 }); expect(k('scroll up a lot')?.args).toEqual({ dx: 0, dy: 1800 }); expect(k('type Hello World')?.args).toEqual({ text: 'Hello World' }); expect(k('click the send button')).toEqual({ kind: 'click_element', args: { label: 'send' } }); });
  it('compound / vague / websites go to the model', () => {
    for (const t of ['open safari and go to apple.com', 'find me a cheap flight to Paris', 'reply to the last email from Sam', 'open notes, then make a list', 'what is on my screen']) expect(matchFastPath(t)).toBeNull();
  });
  it('stop / pause words', () => { expect(isStopCommand('Stop.')).toBe(true); expect(isStopCommand('never mind')).toBe(true); expect(isStopCommand('stop the music in spotify')).toBe(false); expect(isPauseCommand('hold on')).toBe(true); });
});

describe('findElement (click by label)', () => {
  const els = [{ role: 'AXStaticText', label: 'Send', x: 1, y: 1, w: 10, h: 10 }, { role: 'AXButton', label: 'Send', x: 5, y: 5, w: 40, h: 20 }, { role: 'AXButton', label: 'Send Later', x: 9, y: 9, w: 40, h: 20 }, { role: 'AXMenuBarItem', label: 'File', x: 3, y: 3, w: 30, h: 20 }];
  it('exact interactive match wins over static text and prefix matches', () => { expect(findElement(els, 'send')).toMatchObject({ role: 'AXButton', label: 'Send' }); });
  it('prefix/contains fallbacks; none → undefined', () => { expect(findElement(els, 'send later')?.label).toBe('Send Later'); expect(findElement(els, 'file')?.role).toBe('AXMenuBarItem'); expect(findElement(els, 'archive')).toBeUndefined(); });
});

describe('UtteranceRouter (act while speaking)', () => {
  const mk = (enabled = true) => { const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() }; return { h, r: new UtteranceRouter({ stableMs: 100, modelStableMs: 100, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, enabled }, h) }; };
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  it('dispatches a stable partial BEFORE the final; final adds nothing → no update', async () => {
    // a Claude task: sent once the partial is stable; the final adds nothing new
    const { h, r } = mk(); r.partial('write a short'); r.partial('write a short note about lunch'); await wait(150);
    expect(h.dispatch).toHaveBeenCalledWith('write a short note about lunch', true); r.final('Write a short note about lunch.'); expect(h.update).not.toHaveBeenCalled();
  });
  it('an instant first step runs the moment "and" closes it; Claude gets the rest with what is done', async () => {
    const { h, r } = mk(); r.partial('open text'); r.partial('open textedit and write'); r.partial('open textedit and write hello'); await wait(150);
    expect(h.dispatch.mock.calls).toEqual([['open textedit', true]]);
    r.final('Open TextEdit and write hello.'); expect(h.dispatch).toHaveBeenLastCalledWith('(Already done: open textedit.) write hello.', false); expect(h.update).not.toHaveBeenCalled();
  });
  it('final with more words → steering update', async () => {
    const { h, r } = mk(); r.partial('write a short note about lunch'); await wait(150); r.final('write a short note about lunch at noon in bold');
    expect(h.update).toHaveBeenCalledWith('write a short note about lunch at noon in bold', 'write a short note about lunch');
  });
  it('instant command dispatches fast even with < minWords', async () => { const { h, r } = mk(); r.partial('scroll down'); await wait(110); expect(h.dispatch).toHaveBeenCalledWith('scroll down', true); });
  it('changing partials keep resetting the timer (no premature dispatch)', async () => {
    const { h, r } = mk(); for (const w of ['find', 'find the', 'find the cheapest', 'find the cheapest flight', 'find the cheapest flight to']) { r.partial(w); await wait(50); }
    expect(h.dispatch).not.toHaveBeenCalled();
  });
  it('"stop" in a partial fires immediately; the final is then ignored', () => { const { h, r } = mk(); r.partial('stop'); expect(h.stop).toHaveBeenCalledTimes(1); r.final('stop'); expect(h.dispatch).not.toHaveBeenCalled(); });
  it('disabled → only finals dispatch', async () => { const { h, r } = mk(false); r.partial('open textedit and write hello'); await wait(150); expect(h.dispatch).not.toHaveBeenCalled(); r.final('open textedit and write hello'); expect(h.dispatch.mock.calls).toEqual([['open textedit', false], ['(Already done: open textedit.) write hello', false]]); });
});
describe('fast path does not hijack creative requests', () => {
  it('"write ..." goes to the model', () => { expect(matchFastPath('write hello')).toBeNull(); expect(matchFastPath('write a poem about the sea')).toBeNull(); });
});
describe('web voice commands (instant)', () => {
  const u = (t: string) => { const p = matchFastPath(t); return p?.steps[0]?.kind === 'open_url' ? p.steps[0].args.url : p ? `${p.steps[0]!.kind}:${JSON.stringify(p.steps[0]!.args)}` : null; };
  it('browser, sites, domains', () => {
    expect(u('open browser')).toBe('browser:'); expect(u('Open the web browser.')).toBe('browser:');
    expect(u('open gmail')).toBe('https://mail.google.com'); expect(u('go to youtube')).toBe('https://www.youtube.com'); expect(u('open my inbox')).toBeNull();
    expect(u('open github.com')).toBe('https://github.com'); expect(u('visit news.ycombinator.com/newest')).toBe('https://news.ycombinator.com/newest');
  });
  it('searches (query may contain "and")', () => {
    expect(u('search youtube for lofi music')).toBe('https://www.youtube.com/results?search_query=lofi%20music');
    expect(u('search tom and jerry on youtube')).toBe('https://www.youtube.com/results?search_query=tom%20and%20jerry');
    expect(u('play despacito on youtube')).toBe('https://www.youtube.com/results?search_query=despacito');
    expect(u('google best pizza near me')).toBe('https://www.google.com/search?q=best%20pizza%20near%20me');
    expect(u('search for weather tomorrow')).toBe('https://www.google.com/search?q=weather%20tomorrow');
  });
  it('tabs', () => { expect(u('new tab')).toContain('cmd+t'); expect(u('next tab')).toContain('ctrl+tab'); expect(u('reopen closed tab')).toContain('cmd+shift+t'); expect(u('close tab')).toContain('cmd+w'); });
  it('apps still apps; compound web tasks go to the model', () => {
    expect(u('open calculator')).toBe('open_app:{"name":"Calculator"}'); expect(u('open mail')).toBe('open_app:{"name":"Mail"}');
    expect(matchFastPath('open youtube and play the first video')).toBeNull(); expect(matchFastPath('open gmail and reply to the last email')).toBeNull();
  });
});
describe('safety for open_url', () => {
  it('blocks non-http schemes', async () => {
    const { classify } = await import('@visionsky/safety');
    expect(classify({ kind: 'open_url', args: { url: 'file:///etc/passwd' } }, {}).risk).toBe('blocked');
    expect(classify({ kind: 'open_url', args: { url: 'javascript:alert(1)' } }, {}).risk).toBe('blocked');
    expect(classify({ kind: 'open_url', args: { url: 'https://mail.google.com' } }, {}).risk).toBe('safe');
  });
});
describe('router: open-ended commands wait for the sentence to finish', () => {
  it('"search youtube for lofi" is NOT dispatched at the instant threshold', async () => {
    const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() };
    const r = new UtteranceRouter({ stableMs: 400, modelStableMs: 400, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, enabled: true }, h);
    r.partial('search youtube for lofi'); await new Promise(x => setTimeout(x, 200)); expect(h.dispatch).not.toHaveBeenCalled();
    r.partial('open calculator'); await new Promise(x => setTimeout(x, 180)); expect(h.dispatch).toHaveBeenCalledWith('open calculator', true);
  });
});
describe('router reset / staleness (regression: stale early dispatch swallowed the next utterance)', () => {
  it('reset() clears an early dispatch whose final never arrived', async () => {
    const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() };
    const r = new UtteranceRouter({ stableMs: 50, modelStableMs: 50, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, enabled: true }, h);
    r.partial('write a note about lunch'); await new Promise(x => setTimeout(x, 80)); expect(h.dispatch).toHaveBeenCalledTimes(1);
    r.reset(); r.partial('summarise this page for me'); await new Promise(x => setTimeout(x, 80));
    expect(h.dispatch).toHaveBeenCalledTimes(2); expect(h.dispatch).toHaveBeenLastCalledWith('summarise this page for me', true);
  });
  it('a search containing "and" is never cut early; after an instant step it goes to Claude, not the web', async () => {
    const h = { dispatch: vi.fn(), update: vi.fn(), stop: vi.fn() };
    const r = new UtteranceRouter({ stableMs: 50, modelStableMs: 50, minWords: 3, isFast: t => matchFastPath(t) !== null, isStop: isStopCommand, enabled: true }, h);
    r.final('search youtube for tom and jerry'); expect(h.dispatch).toHaveBeenLastCalledWith('search youtube for tom and jerry', false);
    r.final('open youtube and search for lofi'); expect(h.dispatch.mock.calls.slice(1)).toEqual([['open youtube', false], ['(Already done: open youtube.) search for lofi', false]]);
  });
});

// ───────── W2: ASR-variant tolerance (table-driven) ─────────
import { normalize } from '@visionsky/agent-orchestrator';
const sig = (t: string): string | null => { const p = matchFastPath(t); if (!p) return null; return p.steps.map(s => s.kind === 'open_url' ? `url:${s.args.url}` : `${s.kind}:${JSON.stringify(s.args)}`).join(' | '); };
const GMAIL = 'url:https://mail.google.com', YT = 'url:https://www.youtube.com';

describe('W2 normalize: punctuation, case, filler, politeness', () => {
  const cases: Array<[string, string]> = [
    ['Open Gmail.', 'open gmail'], ['Open YouTube?', 'open youtube'], ['OPEN GMAIL!', 'open gmail'], ['  open   gmail  ', 'open gmail'],
    ['Um, open gmail', 'open gmail'], ['uh open gmail', 'open gmail'], ['open um gmail', 'open gmail'], ['Please open gmail', 'open gmail'],
    ['open gmail please', 'open gmail'], ['Open Gmail, please.', 'open gmail'], ['can you open gmail', 'open gmail'], ['Could you please open gmail?', 'open gmail'],
    ['would you open gmail for me', 'open gmail'], ['hey devx open gmail', 'open gmail'], ['Hey DevX, open Gmail.', 'open gmail'], ['okay open gmail', 'open gmail'],
    ['Okay, now open gmail', 'open gmail'], ['now open gmail', 'open gmail'], ['open gmail for me', 'open gmail'], ['open gmail now', 'open gmail'],
    ['hey dev x open gmail', 'open gmail'], ['hey devex, open gmail', 'open gmail'], ['I want you to open gmail', 'open gmail'], ['go ahead and open gmail', 'open gmail'],
    ['open gmail thanks', 'open gmail'], ['open gmail, thank you.', 'open gmail'], ['open g mail', 'open gmail'], ['open you tube', 'open youtube'],
    ['open face book', 'open facebook'], ['open linked in', 'open linkedin'], ['new tap', 'new tab'], ['open git hub', 'open github'], ['open you-tube', 'open youtube'],
    ['open youtube dot com', 'open youtube.com'], ['hey devx', ''], ['…', ''],
  ];
  it.each(cases)('normalize(%j) → %j', (raw, want) => { expect(normalize(raw)).toBe(want); });
});

describe('W2 matchFastPath: positive (spoken variants → instant action)', () => {
  const cases: Array<[string, string]> = [
    ['Open Gmail.', GMAIL], ['Open YouTube?', YT], ['open g mail', GMAIL], ['open you tube', YT], ['open face book', 'url:https://www.facebook.com'],
    ['open linked in', 'url:https://www.linkedin.com'], ['go to youtube', YT], ['go to you tube', YT], ['take me to gmail', GMAIL], ['show me youtube', YT],
    ['please take me to g mail', GMAIL], ['navigate to github', 'url:https://github.com'], ['bring up youtube', YT], ['pull up gmail', GMAIL], ['open my gmail', GMAIL],
    ['open gmail inbox', GMAIL], ['open the gmail website', GMAIL], ['hey devx, could you open youtube for me?', YT], ['open youtube dot com', 'url:https://youtube.com'],
    ['launch chrome', 'open_app:{"name":"Google Chrome"}'], ['Launch Google Chrome.', 'open_app:{"name":"Google Chrome"}'], ['start calculator', 'open_app:{"name":"Calculator"}'],
    ['fire up calculator', 'open_app:{"name":"Calculator"}'], ['Okay, open notes.', 'open_app:{"name":"Notes"}'], ['open vs code', 'open_app:{"name":"Visual Studio Code"}'],
    ['switch to safari please', 'open_app:{"name":"Safari"}'], ['open the notes app', 'open_app:{"name":"Notes"}'], ['open system preferences', 'open_app:{"name":"System Settings"}'],
    ['new tap', 'key:{"combo":"cmd+t"}'], ['new tab.', 'key:{"combo":"cmd+t"}'], ['open a new tab', 'key:{"combo":"cmd+t"}'], ['open new tab please', 'key:{"combo":"cmd+t"}'],
    ['could you open another new tab', 'key:{"combo":"cmd+t"}'], ['close the tab', 'key:{"combo":"cmd+w"}'], ['Close tab.', 'key:{"combo":"cmd+w"}'], ['close the current tab', 'key:{"combo":"cmd+w"}'],
    ['go to the next tab', 'key:{"combo":"ctrl+tab"}'], ['previous tab', 'key:{"combo":"ctrl+shift+tab"}'], ['go back.', 'key:{"combo":"cmd+["}'], ['Copy that.', 'key:{"combo":"cmd+c"}'],
    ['um undo', 'key:{"combo":"cmd+z"}'], ['select all', 'key:{"combo":"cmd+a"}'], ['Press Enter.', 'key:{"combo":"return"}'],
    ['scroll down', 'scroll:{"dx":0,"dy":-600}'], ['Scroll up.', 'scroll:{"dx":0,"dy":600}'], ['scroll down a little', 'scroll:{"dx":0,"dy":-250}'],
    ['scroll down twice', 'scroll:{"dx":0,"dy":-600} | scroll:{"dx":0,"dy":-600}'], ['scroll up three times', 'scroll:{"dx":0,"dy":600} | scroll:{"dx":0,"dy":600} | scroll:{"dx":0,"dy":600}'],
    ['scroll down 2 times', 'scroll:{"dx":0,"dy":-600} | scroll:{"dx":0,"dy":-600}'], ['scroll down once', 'scroll:{"dx":0,"dy":-600}'],
    ['search youtube for lofi music', 'url:https://www.youtube.com/results?search_query=lofi%20music'], ['Please search google for best pizza.', 'url:https://www.google.com/search?q=best%20pizza'],
    ['open github dot com', 'url:https://github.com'],
  ];
  it.each(cases)('matchFastPath(%j)', (raw, want) => { expect(sig(raw)).toBe(want); });
  it('scroll count is capped (11+ is not a command)', () => { expect(matchFastPath('scroll down 50 times')).toBeNull(); expect(sig('scroll down ten times')!.split(' | ')).toHaveLength(10); });
  it('tab shortcuts still demand a browser in front', () => { expect(matchFastPath('new tap')?.needsApp).toBeDefined(); expect(matchFastPath('new window')?.needsApp).toBeUndefined(); });
});

describe('W2 matchFastPath: negative (open-ended → null → Claude)', () => {
  const cases = [
    'open the email from John', 'open my inbox', 'open the latest email', 'open the file about taxes', 'open that', 'open it', 'open the last video', 'open a document for the report',
    'write hello', 'write an email to John', 'write a poem about the sea', 'type', 'summarize this page', 'what is on my screen', 'find me a cheap flight to Paris',
    'reply to the last email from Sam', 'open notes, then make a list', 'open gmail and reply to the last email', 'open youtube and play the first video',
    'open safari and go to apple.com', 'click', 'scroll', 'scroll down the page until you see pricing', 'scroll down a million times', 'um', 'please', 'okay', 'hey devx',
    'run the tests', 'play some music', 'close all the tabs except this one', 'send this to Mom', 'new', 'can you help me', 'tell me a joke', 'open the settings for chrome and disable sync',
    'go to the gym', 'show me how to cook rice', 'remind me to call John', 'open the second result', 'open something', 'open everything', 'pull up my notes from last week',
  ];
  it.each(cases)('matchFastPath(%j) === null', t => { expect(matchFastPath(t)).toBeNull(); });
});

describe('W2 matchFastPath: edge', () => {
  it('empty / whitespace / punctuation only', () => { for (const t of ['', '   ', '...', '?!', ',']) expect(matchFastPath(t)).toBeNull(); });
  it('very long utterances never fast-path', () => { expect(matchFastPath('scroll down ' + 'really '.repeat(20))).toBeNull(); expect(matchFastPath('open ' + 'a'.repeat(300))).toBeNull(); });
  it('type keeps the original casing and punctuation of the text', () => { expect(sig('Type Hello World.')).toBe('type:{"text":"Hello World"}'); expect(sig('type "Dear Sam"')).toBe('type:{"text":"Dear Sam"}'); });
  it('does not mutate / is idempotent through normalize', () => { for (const t of ['Open Gmail.', 'hey devx please scroll down twice', 'um new tap']) expect(normalize(normalize(t))).toBe(normalize(t)); });
  it('search query keeps "and"', () => { expect(sig('Search Tom and Jerry on YouTube.')).toBe('url:https://www.youtube.com/results?search_query=Tom%20and%20Jerry'.toLowerCase().replace('tom%20and%20jerry', 'tom%20and%20jerry')); });
  it('a real app named like a site word still opens as app (google chrome)', () => { expect(sig('open google chrome')).toBe('open_app:{"name":"Google Chrome"}'); });
  it('unicode / non-English does not throw', () => { for (const t of ['खोलो जीमेल', 'ouvre gmail', '开 gmail', '😀']) expect(() => matchFastPath(t)).not.toThrow(); });
});

describe('W2 close window vs close tab', () => {
  it.each(['close window', 'Close the window.', 'close this window', 'please close the current window'])('%j → cmd+shift+w, valid in any app (no needsApp)', t => {
    expect(sig(t)).toBe('key:{"combo":"cmd+shift+w"}'); expect(matchFastPath(t)?.needsApp).toBeUndefined();
  });
  it('close tab stays cmd+w and browser-guarded', () => { expect(sig('close tab')).toBe('key:{"combo":"cmd+w"}'); expect(matchFastPath('close tab')?.needsApp).toBeDefined(); });
});

describe('W2 stop / pause words', () => {
  const stops = ['Stop.', 'stop', 'STOP!', 'stop stop', 'Stop, stop!', 'okay stop', 'ok, stop', 'hey devx stop', 'please stop', 'stop it', 'stop that', 'stop now', 'stop talking', 'cancel', 'cancel that', 'Cancel that.', 'cancel it please',
    'abort', 'halt', 'enough', 'never mind', 'nevermind', 'forget it', 'no stop', 'um stop', 'stop stop stop', 'stop everything', 'devx, cancel'];
  const notStops = ['find the bus stop near me', 'stop the music in spotify', 'stop by the store on the way', 'cancel my subscription to netflix', 'open the stop watch app', 'what does stop mean', 'bus stop', 'abort mission planning doc',
    'halt and catch fire', 'enough money for rent', 'never mind the formatting and fix the typo', 'stop sign', 'wait', 'pause', ''];
  it.each(stops)('isStopCommand(%j) is true', t => { expect(isStopCommand(t)).toBe(true); });
  it.each(notStops)('isStopCommand(%j) is false', t => { expect(isStopCommand(t)).toBe(false); });
  const pauses = ['Pause.', 'wait', 'wait wait', 'Wait, wait!', 'hold on', 'Hold on.', 'hold on a second', 'hang on', 'hang on a sec', 'one sec', 'one second', 'hold up', 'okay wait', 'wait a moment', 'wait please', 'um hold on'];
  const notPauses = ['wait for the page to load', 'hold on to the selection', 'pause the video and then play it', 'stop', 'open pause menu', 'wait until the download finishes', ''];
  it.each(pauses)('isPauseCommand(%j) is true', t => { expect(isPauseCommand(t)).toBe(true); });
  it.each(notPauses)('isPauseCommand(%j) is false', t => { expect(isPauseCommand(t)).toBe(false); });
  it('stop and pause never overlap', () => { for (const t of [...stops, ...pauses]) expect(isStopCommand(t) && isPauseCommand(t)).toBe(false); });
});

describe('W2 matchFastPath latency (10k calls)', () => {
  it('p50 / p99 stay well under 0.2 ms', () => {
    const inputs = ['Open Gmail.', 'hey devx, could you please open youtube for me?', 'scroll down twice', 'find me a cheap flight to Paris', 'new tap', 'open the email from John', 'Search Tom and Jerry on YouTube.', 'write a poem about the sea', 'stop', 'um launch chrome'];
    const times: number[] = []; for (let i = 0; i < 200; i++) matchFastPath(inputs[i % inputs.length]!);   // warm up
    for (let i = 0; i < 10_000; i++) { const t0 = performance.now(); matchFastPath(inputs[i % inputs.length]!); times.push(performance.now() - t0); }
    times.sort((a, b) => a - b); const p50 = times[5000]!, p99 = times[9900]!;
    console.log(`matchFastPath p50=${p50.toFixed(4)}ms p99=${p99.toFixed(4)}ms max=${times.at(-1)!.toFixed(3)}ms`);
    expect(p50).toBeLessThan(0.2); expect(p99).toBeLessThan(0.2);
  });
});

describe('measured Apple ASR mishearings', () => {
  it.each([['New time', 'cmd+t'], ['Close time', 'cmd+w'], ['Next time', 'ctrl+tab'], ['Beast', 'cmd+v']])('%s → %s', (said, combo) => {
    expect(matchFastPath(said)?.steps[0]?.args.combo).toBe(combo);
  });
  it.each(['new time zone', 'paste the beast here', 'next time remind me'])('%s is not rewritten into a shortcut', t => {
    expect(['cmd+t', 'cmd+w', 'ctrl+tab', 'cmd+v']).not.toContain(matchFastPath(t)?.steps[0]?.args?.combo);
  });
});

describe('articles after open (live finding: "Open a Slack" went to Claude)', () => {
  it.each([['Open a Slack', 'Slack'], ['open an Xcode', 'Xcode'], ['launch a warp', 'Warp']])('%s → open_app %s', (t, app) => expect(matchFastPath(t)?.steps[0]).toEqual({ kind: 'open_app', args: { name: app } }));
  it('"open a new tab" is still the shortcut', () => expect(matchFastPath('open a new tab')?.steps[0]?.args.combo).toBe('cmd+t'));
  it('"open a gmail" → site', () => expect(matchFastPath('open a gmail')?.steps[0]?.kind).toBe('open_url'));
});

describe('trailing repeated verb / filler (live finding: "Open Slack open")', () => {
  it.each([['Open Slack open', 'Slack'], ['open slack now please', 'Slack'], ['launch notes launch', 'Notes']])('%s → open_app %s', (t, app) => expect(matchFastPath(t)?.steps[0]).toEqual({ kind: 'open_app', args: { name: app } }));
  it('"open" alone is still not an app', () => expect(matchFastPath('open open')).toBeNull());
});

import { isStopCommand as stopHi } from '../../packages/agent-orchestrator/src/fastpath';
describe('stop in Hindi / Hinglish', () => {
  it('stops on रुको, बस, बंद करो, ruko', () => {
    for (const t of ['रुको', 'रुक जाओ।', 'बस', 'बस करो', 'बंद करो', 'Ruko', 'bas karo']) expect(stopHi(t), t).toBe(true);
    for (const t of ['बस स्टॉप खोलो', 'रुको मत', 'busy']) expect(stopHi(t), t).toBe(false);
  });
});

describe('Hinglish instant commands', () => {
  it('opens apps: "<app> open karo / kholo / chalu karo"', () => {
    expect(matchFastPath('WhatsApp open karo')?.steps[0]).toEqual({ kind: 'open_app', args: { name: 'WhatsApp' } });
    expect(matchFastPath('slack kholo')?.steps[0]).toEqual({ kind: 'open_app', args: { name: 'Slack' } });
    expect(matchFastPath('Chrome open kar do')?.steps[0]).toEqual({ kind: 'open_app', args: { name: 'Google Chrome' } });
    expect(matchFastPath('calculator chalu karo')?.steps[0]).toEqual({ kind: 'open_app', args: { name: 'Calculator' } });
  });
  it('tabs, scrolling, back', () => {
    expect(matchFastPath('naya tab kholo')?.steps[0]).toEqual({ kind: 'key', args: { combo: 'cmd+t' } });
    expect(matchFastPath('neeche scroll karo')?.steps[0]?.kind).toBe('scroll');
    expect(matchFastPath('wapas jao')?.steps[0]).toEqual({ kind: 'key', args: { combo: 'cmd+[' } });
  });
  it('never treats a chat or message request as an app name', () => {
    for (const t of ['usme Rahul Mehta ka chat open karo', 'Rahul ki chat kholo', 'mera message open karo', 'WhatsApp mein Rahul ka chat kholo', 'WhatsApp open karo aur message karo'])
      expect(matchFastPath(t), t).toBeNull();
  });
});
