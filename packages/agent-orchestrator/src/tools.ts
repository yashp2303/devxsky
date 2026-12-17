import { z } from 'zod';
import type { ActionKind, ActionRequest } from '@visionsky/shared';

const xy = { x: z.number().describe('x in screenshot pixels'), y: z.number().describe('y in screenshot pixels') };
const intent = z.string().optional().describe('What you are targeting/doing, e.g. "Send button". Used for safety review.');

export interface ToolDef { name: string; kind: ActionKind; description: string; shape: z.ZodRawShape }
export const TOOLS: ToolDef[] = [
  { name: 'screenshot', kind: 'screenshot', description: 'Capture the screen. Returns an image; all coordinates are in its pixel space.', shape: {} },
  { name: 'read_ui', kind: 'read_ui', description: 'List interactive UI elements of the frontmost app (role, label, center, size) from the Accessibility tree.', shape: { limit: z.number().optional() } },
  { name: 'click_element', kind: 'click_element', description: 'FASTEST & most precise: click a UI control of the frontmost app by its accessible label (e.g. "Send", "New Document", "7"). Use read_ui labels. Set app to search a specific app window instead (e.g. a floating window). Falls back with an error if not found — then use click with coordinates.', shape: { label: z.string(), role: z.string().optional(), app: z.string().optional(), intent } },
  { name: 'click', kind: 'click', description: 'Left click.', shape: { ...xy, intent } },
  { name: 'double_click', kind: 'double_click', description: 'Double click.', shape: { ...xy, intent } },
  { name: 'right_click', kind: 'right_click', description: 'Right click.', shape: { ...xy, intent } },
  { name: 'move', kind: 'move', description: 'Move the pointer without clicking.', shape: xy },
  { name: 'drag', kind: 'drag', description: 'Press at (x,y), drag to (x2,y2), release.', shape: { ...xy, x2: z.number(), y2: z.number(), intent } },
  { name: 'scroll', kind: 'scroll', description: 'Scroll by pixels. dy>0 scrolls up (content moves down), dy<0 scrolls down.', shape: { dx: z.number().optional(), dy: z.number().optional() } },
  { name: 'type_text', kind: 'type', description: 'Type text into the focused field. A trailing newline presses Return.', shape: { text: z.string(), intent } },
  { name: 'press_key', kind: 'key', description: 'Press a key or combo, e.g. "cmd+space", "return", "cmd+shift+4", "escape".', shape: { combo: z.string(), intent } },
  { name: 'open_app', kind: 'open_app', description: 'Open or switch to an application by name.', shape: { name: z.string() } },
  { name: 'open_url', kind: 'open_url', description: 'Open an http(s) URL in the default browser (fastest way to reach a website, e.g. https://mail.google.com). If a browser is already in front it navigates the current tab; set newTab true to keep the current page. Use url "browser:" to just open the browser.', shape: { url: z.string(), newTab: z.boolean().optional() } },
  { name: 'wait', kind: 'wait', description: 'Wait up to 5000 ms.', shape: { ms: z.number().optional() } },
  { name: 'annotate', kind: 'annotate', description: 'Draw on screen for the user: shape=circle(x,y,r) | box(x,y,w,h) | arrow(x,y,x2,y2) | text(x,y,text) | caption(text). Optional color and label.',
    shape: { shape: z.enum(['circle', 'box', 'arrow', 'text', 'caption']), x: z.number().optional(), y: z.number().optional(), r: z.number().optional(), w: z.number().optional(), h: z.number().optional(), x2: z.number().optional(), y2: z.number().optional(), text: z.string().optional(), color: z.string().optional(), label: z.string().optional() } },
  { name: 'do_actions', kind: 'batch', description: 'FAST PATH: run several steps in one call, e.g. click a field, type, press return. Each step: {action: click|double_click|right_click|move|drag|scroll|type|key|open_app|wait|annotate, ...same args as the single tools (type uses text, key uses combo)}. Stops at the first failed/denied step. Returns ONE screenshot at the end. Prefer this whenever you already know the next 2+ steps.',
    shape: { steps: z.array(z.record(z.any())).min(1).max(20) } },
  { name: 'clear_annotations', kind: 'clear_annotations', description: 'Remove all on-screen annotations.', shape: {} },
];
export const toolByName = (n: string) => TOOLS.find(t => t.name === n);
export function toRequest(name: string, input: Record<string, unknown>): ActionRequest {
  const t = toolByName(name); if (!t) throw new Error(`unknown tool ${name}`);
  const { intent: i, ...args } = input; return { kind: t.kind, args, intent: typeof i === 'string' ? i : undefined };
}
