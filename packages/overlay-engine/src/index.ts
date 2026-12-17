import { Annotation, DevxEvent, Emitter, now } from '@visionsky/shared';
import { randomUUID } from 'node:crypto';

type DistOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;
export type NewAnnotation = DistOmit<Annotation, 'id'> & { id?: string };
/** Annotation store. Rendering happens in the transparent Electron overlay window (apps/desktop). */
export class OverlayEngine {
  private items = new Map<string, Annotation>();
  private timers = new Map<string, NodeJS.Timeout>();
  constructor(private events: Emitter<DevxEvent>, private ttlMs = 8000) {}
  add(a: NewAnnotation, ttlMs = this.ttlMs): string {
    const id = a.id ?? randomUUID();
    const full = { ...a, id } as Annotation;
    this.items.set(id, full);
    this.events.emit({ t: 'annotation', op: 'add', annotation: full, at: now() });
    if (ttlMs > 0) { const t = setTimeout(() => this.remove(id), ttlMs); t.unref?.(); this.timers.set(id, t); }
    return id;
  }
  remove(id: string) { this.items.delete(id); clearTimeout(this.timers.get(id)); this.timers.delete(id); this.events.emit({ t: 'annotation', op: 'clear', annotation: { id } as Annotation, at: now() }); }
  clear() { for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); this.items.clear(); this.events.emit({ t: 'annotation', op: 'clear', at: now() }); }
  list(): Annotation[] { return [...this.items.values()]; }
}
