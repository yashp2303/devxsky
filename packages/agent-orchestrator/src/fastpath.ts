import type { ActionRequest } from '@visionsky/shared';

/**
 * Deterministic voice/text command router (idea from DiveSky's phrase router): simple, unambiguous commands
 * run instantly through the SAME safety executor without a model round-trip. Anything compound or unclear → null → Claude.
 */
export interface FastPlan { steps: ActionRequest[]; say: string; /** only valid when this app is in front (e.g. tab shortcuts → a browser) */ needsApp?: RegExp }
export const BROWSERS = /chrome|safari|arc|firefox|edge|brave|opera|vivaldi|orion|zen|chromium/i;
const BROWSER_ONLY = new Set(['cmd+t', 'cmd+w', 'cmd+[', 'cmd+]', 'cmd+r', 'ctrl+tab', 'ctrl+shift+tab', 'cmd+shift+t', 'cmd+l']);

const KEYS: Record<string, string> = {
  enter: 'return', return: 'return', escape: 'escape', esc: 'escape', tab: 'tab', space: 'space', delete: 'delete', backspace: 'backspace',
  up: 'up', down: 'down', left: 'left', right: 'right', 'page up': 'pageup', 'page down': 'pagedown', home: 'home', end: 'end',
};
const SHORTCUTS: Array<[RegExp, string, string]> = [
  [/^copy( that| it)?$/, 'cmd+c', 'Copied'], [/^paste( it)?$/, 'cmd+v', 'Pasted'], [/^cut( it)?$/, 'cmd+x', 'Cut'],
  [/^undo( that)?$/, 'cmd+z', 'Undone'], [/^redo$/, 'cmd+shift+z', 'Redone'], [/^select all$/, 'cmd+a', 'Selected all'],
  [/^save( it| this| the file)?$/, 'cmd+s', 'Saved'], [/^(?:(?:open|create|make|start) )?(?:a |another )?new tab$/, 'cmd+t', 'New tab'], [/^close (?:this |the |that |current |the current )?tab$/, 'cmd+w', 'Closed tab'],
  [/^(?:(?:open|create|make) )?(?:a |another )?new window$/, 'cmd+n', 'New window'], [/^(?:go|navigate|page) back$/, 'cmd+[', 'Back'], [/^(?:go|navigate|page) forward$/, 'cmd+]', 'Forward'],
  [/^(refresh|reload)( the page)?$/, 'cmd+r', 'Reloaded'], [/^(?:(?:go to|switch to) (?:the )?)?(?:next|switch) tabs?$/, 'ctrl+tab', 'Next tab'], [/^(?:(?:go to|switch to) (?:the )?)?(?:previous|prior|last) tab$/, 'ctrl+shift+tab', 'Previous tab'],
  [/^(reopen|restore) (the )?(last |closed )?tab$/, 'cmd+shift+t', 'Reopened tab'], [/^(zoom in|bigger)$/, 'cmd+=', 'Zoomed in'], [/^(zoom out|smaller)$/, 'cmd+-', 'Zoomed out'],
  [/^(full ?screen|go full ?screen)$/, 'ctrl+cmd+f', 'Full screen'], [/^(address bar|focus the address bar)$/, 'cmd+l', 'Address bar'], [/^close (?:this |the |that |current |the current )?window$/, 'cmd+shift+w', 'Closed window'], [/^find$/, 'cmd+f', 'Find'], [/^spotlight$/, 'cmd+space', 'Spotlight'],
];
const SITES: Record<string, string> = {
  gmail: 'https://mail.google.com', 'google mail': 'https://mail.google.com', youtube: 'https://www.youtube.com', google: 'https://www.google.com',
  'google drive': 'https://drive.google.com', drive: 'https://drive.google.com', 'google docs': 'https://docs.google.com', 'google sheets': 'https://sheets.google.com',
  'google calendar': 'https://calendar.google.com', 'google maps': 'https://maps.google.com', maps: 'https://maps.google.com', github: 'https://github.com',
  twitter: 'https://x.com', x: 'https://x.com', linkedin: 'https://www.linkedin.com', facebook: 'https://www.facebook.com', instagram: 'https://www.instagram.com',
  reddit: 'https://www.reddit.com', amazon: 'https://www.amazon.com', netflix: 'https://www.netflix.com', chatgpt: 'https://chatgpt.com', wikipedia: 'https://www.wikipedia.org',
  'whatsapp web': 'https://web.whatsapp.com', 'stack overflow': 'https://stackoverflow.com', claude: 'https://claude.ai', 'hacker news': 'https://news.ycombinator.com',
};
const SEARCH: Record<string, (q: string) => string> = {
  youtube: q => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, google: q => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  amazon: q => `https://www.amazon.com/s?k=${encodeURIComponent(q)}`, github: q => `https://github.com/search?q=${encodeURIComponent(q)}`,
  wikipedia: q => `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`, maps: q => `https://www.google.com/maps/search/${encodeURIComponent(q)}`,
};
const url = (u: string, say: string): FastPlan => ({ steps: [{ kind: 'open_url', args: { url: u } }], say });
/** Web commands are matched BEFORE the compound check: a search query may contain "and". */
function matchWeb(t: string): FastPlan | null {
  let m: RegExpMatchArray | null;
  if (/^(open|launch|start)( up)?( the| my)?( web)? browser$/.test(t)) return url('browser:', 'Opened your browser');
  if ((m = t.match(/^(?:search|look up|find)(?: on)? (youtube|google|amazon|github|wikipedia|maps) for (.+)$/)) || (m = t.match(/^(?:search|look up) (.+?) on (youtube|google|amazon|github|wikipedia|maps)$/))) {
    const [site, q] = SEARCH[m[1]!] ? [m[1]!, m[2]!] : [m[2]!, m[1]!]; return url(SEARCH[site]!(q), `Searching ${site} for ${q}`);
  }
  if ((m = t.match(/^play (.+?) on youtube$/))) return url(SEARCH.youtube!(m[1]!), `Searching YouTube for ${m[1]}`);
  if ((m = t.match(/^(?:youtube|google) (.+)$/)) && !SITES[t]) { const site = t.startsWith('youtube') ? 'youtube' : 'google'; return url(SEARCH[site]!(m[1]!), `Searching ${site} for ${m[1]}`); }
  if ((m = t.match(/^(?:search(?: the web)?|google)(?: for)? (.+)$/))) return url(SEARCH.google!(m[1]!), `Searching Google for ${m[1]}`);
  if ((m = t.match(/^(?:open|go to|show me|launch|visit|take me to|navigate to|head to|bring up|pull up|go on) (?:the |a |an )?(?:my )?([a-z][a-z .]{0,30}?)(?: website| site| page| inbox)?$/)) && SITES[m[1]!]) return url(SITES[m[1]!]!, `Opened ${m[1]}`);
  if ((m = t.match(/^(?:open|go to|visit|navigate to|head to|take me to) ((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|dev|co|in|edu|gov|app)(?:\/\S*)?)$/))) return url(m[1]!.startsWith('http') ? m[1]! : `https://${m[1]}`, `Opened ${m[1]}`);
  return null;
}
const COMPOUND = /\b(and|then|after|before|but|if|while|also|aur|phir|fir)\b|,|;|और|फिर/;

const LEAD = /^(?:(?:hey|hi|ok|okay|alright|all right|so|well|um+|uh+|er|erm|hmm+|dev ?x(?:die)?|devex|computer|please|kindly|can you|could you|would you|will you|i want you to|i need you to|i would like you to|i'd like you to|go ahead and|just|now|let's|let us)\b[,\s]*)+/;
const TRAIL = /(?:[,\s]+(?:please|for me|now|right now|thanks|thank you|real quick|quickly|ok|okay))+$/;
const INNER_FILLER = /\b(?:um+|uh+|erm?|hmm+)\b/g;
/** Apple's recognizer splits/merges brand words; fold them back so SITES / app names match. */
const ASR_FIXES: Array<[RegExp, string]> = [
  [/\bg[ -]?mail\b/g, 'gmail'], [/\byou[ -]?tube\b/g, 'youtube'], [/\bface[ -]?book\b/g, 'facebook'], [/\blinked[ -]?in\b/g, 'linkedin'],
  [/\binsta[ -]?gram\b/g, 'instagram'], [/\bwhats[ -]?app\b/g, 'whatsapp'], [/\bnet[ -]?flix\b/g, 'netflix'], [/\bgit[ -]?hub\b/g, 'github'],
  [/\bchat[ -]?g[ -]?p[ -]?t\b/g, 'chatgpt'], [/\bwiki[ -]?pedia\b/g, 'wikipedia'], [/\bnew (?:tap|tub|tabs)\b/g, 'new tab'],
  [/\b(close|reopen|next|previous|switch) (?:the )?(?:tap|tub)\b/g, '$1 tab'],
  // measured mishearings from Apple's recognizer (tests/integration/voice-real.test.ts); whole-command only, so
  // "new time zone" or "paste the beast" are untouched
  [/^(new|close|next|previous|reopen) (?:time|tom|tim|tub|top)$/g, '$1 tab'], [/^(?:beast|based|pays|paced|pasted)$/g, 'paste'], [/\s+dot\s+(com|org|net|io|ai|dev|co|in|edu|gov|app)\b/g, '.$1'],
];
/** Hinglish → the English command it means ("WhatsApp open karo" → "open whatsapp"). Chat / message / possessive
 *  phrases ("Rahul ka chat kholo", "usme message karo") are never app names: they stay with Claude. */
const HI_NOT_APP = /\b(ka|ki|ke|ko|mein|me|main|usme|isme|uska|uski|unka|chat|chats|message|msg|bande|banda|wale|wala|vala|vale|wali|naam|name|mera|meri|mere|apna|apni|tera|teri)\b/;
function hinglish(s: string): string {
  if (/^(?:ek )?(?:naya|nayi|new) tab (?:kholo|khol do|open karo|open kar do|chahiye)$/.test(s)) return 'new tab';
  if (/^(?:neeche|niche|nichay) scroll (?:karo|kar do|kijiye)$/.test(s)) return 'scroll down';
  if (/^(?:upar|oopar|uper) scroll (?:karo|kar do|kijiye)$/.test(s)) return 'scroll up';
  if (/^(?:wapas|vapas|peeche|piche) (?:jao|jaao|chalo|jaiye)$/.test(s)) return 'go back';
  const m = s.match(/^(.{2,30}?) (?:ko )?(?:open|khol|chalu|start|launch)(?: (?:karo|kar do|kardo|kijiye|karna hai|karna|kar|do|dijiye|please))+$/)
         ?? s.match(/^(.{2,30}?) (?:kholo|khol do|kholiye|kholna hai|khol)$/);
  return m && !HI_NOT_APP.test(m[1]!) ? `open ${m[1]}` : s;
}
const LEAD_VERB_FIX = /^(?:fire up|bring up|pull up|boot up|open up|launch up)\b/;

export function normalize(t: string): string {
  let s = t.toLowerCase().replace(/[’‘]/g, "'").replace(/[.!?。…]+(?=\s|$)/g, ' ').replace(INNER_FILLER, ' ').replace(/^[,;:\s]+/, '').replace(/\s+/g, ' ').trim();
  s = s.replace(LEAD, '').replace(/[,;:\s]+$/, '').replace(TRAIL, '').replace(/[,;:\s]+$/, '');
  if (LEAD_VERB_FIX.test(s) && !/^(?:bring|pull) up /.test(s)) s = s.replace(LEAD_VERB_FIX, 'open');
  for (const [re, to] of ASR_FIXES) s = s.replace(re, to);
  s = hinglish(s);
  // recognizer partials sometimes repeat the verb or trail a filler ("open slack open", "open slack now please")
  if (/^(?:open|launch|start|go to|switch to) \S/.test(s)) s = s.replace(/(?: (?:open|launch|start|please|now|right now|for me))+$/, '');
  return s.replace(/\s+/g, ' ').trim();
}

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const countOf = (w: string): number | null => { const n = /^\d+$/.test(w) ? +w : NUM[w]; return n && n >= 1 && n <= 10 ? n : null; };
const APP_ALIAS: Record<string, string> = {
  chrome: 'Google Chrome', 'google chrome': 'Google Chrome', vscode: 'Visual Studio Code', 'vs code': 'Visual Studio Code', 'visual studio code': 'Visual Studio Code',
  'system preferences': 'System Settings', settings: 'System Settings', 'system settings': 'System Settings', whatsapp: 'WhatsApp', textedit: 'TextEdit', 'text edit': 'TextEdit',
  imessage: 'Messages', itunes: 'Music', 'app store': 'App Store', 'activity monitor': 'Activity Monitor',
};
/** Words that mean the "app name" is really a description of content ("the email from john") → Claude. */
const NOT_AN_APP = /\b(from|about|with|for|to|that|which|where|in|on|and|of|by|at|into|me|my|your|our|it|them|this|these|those|something|anything|everything|all|email|emails|inbox|file|files|folder|document|link|page|tab|result|results|video|song|first|last|latest|next|previous|new|old|recent)\b/;

export function matchFastPath(raw: string): FastPlan | null {
  const t = normalize(raw);
  if (!t) return null;
  const web = matchWeb(t); if (web) return web;
  if (t.length > 60 || COMPOUND.test(t)) return null;
  let m: RegExpMatchArray | null;
  for (const [re, combo, say] of SHORTCUTS) if (re.test(t)) return { steps: [{ kind: 'key', args: { combo } }], say, needsApp: BROWSER_ONLY.has(combo) && !/window/.test(t) ? BROWSERS : undefined };
  if ((m = t.match(/^(?:press|hit) (?:the )?(.+?)(?: key)?$/)) && (KEYS[m[1]!] || /^(cmd|command|shift|ctrl|control|alt|option)[+ ]/.test(m[1]!)))
    { const combo = KEYS[m[1]!] ?? m[1]!.replace(/command/g, 'cmd').replace(/control/g, 'ctrl').replace(/option/g, 'alt').replace(/ /g, '+'); return { steps: [{ kind: 'key', args: { combo } }], say: `Pressed ${m[1]}` }; }
  if ((m = t.match(/^scroll (up|down)(?: (a lot|more|all the way|a (?:little|bit)(?: bit)?|slightly))?(?: (\w+)(?: times?)?)?$/))) {
    const sz = m[2] ?? ''; const n = m[3] ? countOf(m[3]) : 1; if (n === null) return null;
    const unit = /lot|more|all the way/.test(sz) ? 1800 : /little|bit|slight/.test(sz) ? 250 : 600; const dy = (m[1] === 'up' ? 1 : -1) * unit;
    return { steps: Array.from({ length: n }, () => ({ kind: 'scroll' as const, args: { dx: 0, dy } })), say: `Scrolled ${m[1]}${n > 1 ? ` ${n} times` : ''}` };
  }
  if ((m = t.match(/^(?:open|launch|start|switch to) (?:the |a |an )?(?:app )?([a-z0-9][\w .&'-]{1,40}?)(?: app| application)?$/))) {
    if (/^(my|your|our|his|her|their|a|an|some) /.test(m[1]!)) return null;   // "open my inbox" is not an app name → model
    if (NOT_AN_APP.test(m[1]!) && !APP_ALIAS[m[1]!] && !/^(app store|new mail)$/.test(m[1]!) || m[1]!.split(' ').length > 4) return null;
    const name = APP_ALIAS[m[1]!] ?? m[1]!.replace(/\b\w/g, c => c.toUpperCase());
    if (/\.(com|org|net|io|ai)\b|www\.|https?:/.test(m[1]!)) return null;                // websites → Claude
    return { steps: [{ kind: 'open_app', args: { name } }], say: `Opened ${name}` };
  }
  if ((m = raw.trim().match(/^type\s+(?:the text\s+)?["“]?(.+?)["”]?[.]?$/i)) && m[1]!.length <= 200) return { steps: [{ kind: 'type', args: { text: m[1]! } }], say: 'Typed' };
  if ((m = t.match(/^(?:click|tap|press|hit|select|choose) (?:on )?(?:the )?(.+?)(?: button| link| tab| menu| item| option| icon)?$/)) && m[1]!.split(' ').length <= 5)
    return { steps: [{ kind: 'click_element', args: { label: m[1]! } }], say: `Clicked ${m[1]}` };
  return null;
}

const STOP_RE = /^(?:no )?(?:(?:stop|cancel|abort|halt|enough|never ?mind|forget it)(?: it| that| this| talking| everything| all| right there)?(?: now)? ?)+$/;
const PAUSE_RE = /^(?:(?:pause|wait|hold on|hold up|hang on|one sec(?:ond)?|one moment)(?: a (?:sec(?:ond)?|moment|minute|bit))?(?: please)? ?)+$/;
const flat = (raw: string) => normalize(raw).replace(/[,;:]/g, ' ').replace(/\s+/g, ' ').trim();
// Hindi / Hinglish stop: "रुको", "रुक जाओ", "बस", "बंद करो", "ruko", "bas karo".
const STOP_HI_RE = /^(?:(?:रुको|रुक जाओ|रुकिए|बस|बस करो|बंद करो|ठहरो|मत करो|ruko|ruk jao|bas|bas karo|band karo)\s*)+$/;
export const isStopCommand = (raw: string) => STOP_RE.test(flat(raw)) || STOP_HI_RE.test(raw.toLowerCase().replace(/[.,!?।]/g, ' ').replace(/\s+/g, ' ').trim());
export const isPauseCommand = (raw: string) => PAUSE_RE.test(flat(raw));
