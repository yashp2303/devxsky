export type TaskState =
  | 'IDLE' | 'LISTENING' | 'THINKING' | 'OBSERVING' | 'EXECUTING'
  | 'WAITING_FOR_APPROVAL' | 'PAUSED' | 'INTERRUPTED' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export const TERMINAL_STATES: ReadonlySet<TaskState> = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

/** Legal transitions of the task state machine (see docs/architecture). */
export const TRANSITIONS: Record<TaskState, TaskState[]> = {
  IDLE: ['LISTENING', 'THINKING', 'CANCELLED'],
  LISTENING: ['THINKING', 'IDLE', 'CANCELLED'],
  THINKING: ['OBSERVING', 'EXECUTING', 'WAITING_FOR_APPROVAL', 'COMPLETED', 'FAILED', 'PAUSED', 'INTERRUPTED', 'CANCELLED'],
  OBSERVING: ['THINKING', 'EXECUTING', 'COMPLETED', 'FAILED', 'PAUSED', 'INTERRUPTED', 'CANCELLED'],
  EXECUTING: ['OBSERVING', 'THINKING', 'WAITING_FOR_APPROVAL', 'COMPLETED', 'FAILED', 'PAUSED', 'INTERRUPTED', 'CANCELLED'],
  WAITING_FOR_APPROVAL: ['EXECUTING', 'THINKING', 'INTERRUPTED', 'CANCELLED', 'FAILED'],
  PAUSED: ['THINKING', 'EXECUTING', 'CANCELLED'],
  INTERRUPTED: ['THINKING', 'PAUSED', 'CANCELLED', 'FAILED'],
  COMPLETED: ['IDLE', 'THINKING'],
  FAILED: ['IDLE', 'THINKING'],
  CANCELLED: ['IDLE', 'THINKING'],
};

export type ActionKind =
  | 'screenshot' | 'move' | 'click' | 'double_click' | 'right_click' | 'drag'
  | 'scroll' | 'type' | 'key' | 'open_app' | 'read_ui' | 'annotate' | 'clear_annotations' | 'wait' | 'batch' | 'click_element' | 'open_url';

export interface ActionRequest {
  kind: ActionKind;
  args: Record<string, unknown>;
  /** Free-text description the model gave for what it is doing / targeting. */
  intent?: string;
}

export type Risk = 'safe' | 'sensitive' | 'blocked';
export interface SafetyDecision { risk: Risk; reason: string; category?: string }

export type Annotation =
  | { id: string; type: 'circle'; x: number; y: number; r: number; color?: string; label?: string }
  | { id: string; type: 'box'; x: number; y: number; w: number; h: number; color?: string; label?: string }
  | { id: string; type: 'arrow'; x: number; y: number; x2: number; y2: number; color?: string; label?: string }
  | { id: string; type: 'text'; x: number; y: number; text: string; color?: string }
  | { id: string; type: 'caption'; text: string };

/** Everything the UI/overlay/loggers see. One typed stream. */
export type DevxEvent =
  | { t: 'state'; state: TaskState; at: number; detail?: string }
  | { t: 'assistant_text'; text: string; final: boolean; at: number }
  | { t: 'action'; action: ActionRequest; phase: 'start' | 'done' | 'error' | 'denied'; ms?: number; error?: string; at: number }
  | { t: 'approval_request'; id: string; action: ActionRequest; reason: string; at: number }
  | { t: 'approval_result'; id: string; approved: boolean; at: number }
  | { t: 'annotation'; op: 'add' | 'clear'; annotation?: Annotation; at: number }
  | { t: 'takeover'; kind: 'mouse' | 'keyboard'; at: number }
  | { t: 'estop'; source: 'escape' | 'button' | 'shortcut'; at: number }
  | { t: 'error'; message: string; at: number };

export type Listener<T> = (e: T) => void;
export class Emitter<T> {
  private ls = new Set<Listener<T>>();
  on(l: Listener<T>): () => void { this.ls.add(l); return () => this.ls.delete(l); }
  emit(e: T): void { for (const l of [...this.ls]) { try { l(e); } catch { /* listener errors must not break the pipeline */ } } }
}

export class CancellationToken {
  private _cancelled = false; private _reason = ''; private cbs: Array<() => void> = [];
  get cancelled(): boolean { return this._cancelled; }
  get reason(): string { return this._reason; }
  cancel(reason = 'cancelled'): void {
    if (this._cancelled) return;
    this._cancelled = true; this._reason = reason;
    for (const c of this.cbs) { try { c(); } catch { /* ignore */ } }
  }
  onCancel(cb: () => void): void { if (this._cancelled) cb(); else this.cbs.push(cb); }
  throwIfCancelled(): void { if (this._cancelled) throw new CancelledError(this._reason); }
}
export class CancelledError extends Error { constructor(reason: string) { super(`cancelled: ${reason}`); this.name = 'CancelledError'; } }

export const now = (): number => Date.now();
export const sleep = (ms: number, tok?: CancellationToken): Promise<void> =>
  new Promise(res => { const t = setTimeout(res, ms); tok?.onCancel(() => { clearTimeout(t); res(); }); });
