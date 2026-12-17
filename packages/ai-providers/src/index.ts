import { Emitter } from '@visionsky/shared';

export interface ProviderCapabilities {
  liveAudioInput: boolean;   // can ingest a continuous mic stream natively
  liveVideoInput: boolean;   // can ingest a continuous frame stream natively
  imageInput: boolean;       // can see screenshots (via tool results or messages)
  audioOutput: boolean;
  toolCalling: boolean;
  midTaskMessages: boolean;  // accepts new user messages while a turn is running
  localOnly: boolean;
}

export type ProviderEvent =
  | { t: 'text'; text: string; final: boolean }
  | { t: 'tool_use'; name: string; input: unknown }
  | { t: 'turn_done'; ok: boolean; summary?: string }
  | { t: 'session'; id: string }
  | { t: 'error'; message: string };

export class UnsupportedCapability extends Error {
  constructor(public cap: string, provider: string) { super(`${provider} does not support ${cap}`); this.name = 'UnsupportedCapability'; }
}

export interface ProviderStartOptions {
  /** MCP HTTP endpoint exposing VisionSky's tools (safety-gated). */
  toolHostUrl?: string; toolHostToken?: string;
  systemPrompt: string;
  model?: string;
  /** Claude Code reasoning effort: low = fastest. */
  effort?: 'low' | 'medium' | 'high';
  cwd?: string;
}

/** Common interface. A provider that lacks a capability throws UnsupportedCapability — it must not pretend. */
export interface AgentProvider {
  readonly id: string;
  readonly capabilities: ProviderCapabilities;
  readonly events: Emitter<ProviderEvent>;
  connect(opts: ProviderStartOptions): Promise<void>;
  disconnect(): Promise<void>;
  /** images: base64 JPEGs attached to this user message (e.g. current screen). */
  sendText(text: string, images?: string[]): Promise<void>;
  sendAudio(pcm16k: Uint8Array): Promise<void>;
  sendVideoFrame(jpeg: Uint8Array, ts: number): Promise<void>;
  interrupt(): Promise<void>;
  reconnect(): Promise<void>;
  /** Optional: drop the conversation and have a warm, empty one ready for the next task. */
  fresh?(): Promise<void>;
}

export * from './claude-code.js';
export * from './mock.js';
