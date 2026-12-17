import { writeFileSync } from 'node:fs';
import { Emitter } from '@visionsky/shared';
import type { NativeEvent, NativeTransport } from '@visionsky/computer-control';

export class FakeNative implements NativeTransport {
  events = new Emitter<NativeEvent>();
  calls: Array<{ cmd: string; args: any }> = [];
  front = { app: 'TextEdit', windowTitle: 'Untitled' };
  elements: any[] = [{ role: 'AXButton', label: 'Send', x: 640, y: 400, w: 80, h: 30 }, { role: 'AXButton', label: 'Bold', x: 100, y: 100, w: 40, h: 30 }];
  axSetOk = true; shotCounter = 0; shotsChange = true; delayMs = 0; yielded = false;
  async call(cmd: string, args: any = {}): Promise<any> {
    this.calls.push({ cmd, args });
    if (this.delayMs) await new Promise(r => setTimeout(r, this.delayMs));
    if (['click','double_click','right_click','move','drag','scroll','type','key'].includes(cmd) && this.yielded) throw new Error('user_has_control');
    switch (cmd) {
      case 'front': return this.front;
      case 'set_focused_value': return { ok: this.axSetOk, value: args.value };
      case 'ax': return { elements: this.elements.map(e => ({ ...e, x: e.x * 1.15, y: e.y * 1.15, w: e.w * 1.15, h: e.h * 1.15 })) };
      case 'screenshot': writeFileSync(args.path, Buffer.from(`jpg-${this.shotsChange ? this.shotCounter++ : 0}`)); return { path: args.path, width: 1280, height: 832, screenWidth: 1470, screenHeight: 956 };
      case 'permissions': return { accessibility: true, screenRecording: true };
      case 'yield_clear': this.yielded = false; return {};
      default: return {};
    }
  }
  close() {}
  count(cmd: string) { return this.calls.filter(c => c.cmd === cmd).length; }
}
