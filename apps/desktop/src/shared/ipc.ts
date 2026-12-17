import { z } from 'zod';
/** Every renderer→main message is validated against these schemas. */
export const Schemas = {
  submit: z.object({ text: z.string().min(1).max(4000) }).strict(),
  approve: z.object({ id: z.string().uuid(), approved: z.boolean() }).strict(),
  permKind: z.object({ kind: z.enum(['screen', 'accessibility', 'microphone', 'speech']) }).strict(),
  openPane: z.object({ pane: z.enum(['speech', 'microphone']) }).strict(),
  settingsSet: z.object({
    model: z.enum(['default', 'sonnet', 'opus', 'haiku', 'fable']).optional(),
    speed: z.enum(['fastest', 'balanced', 'careful']).optional(),
    speakReplies: z.boolean().optional(),
    autoListen: z.boolean().optional(),
    overlayColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    approvalTimeoutSec: z.number().int().min(5).max(300).optional(),
    askBeforeSensitive: z.boolean().optional(),
    vocabulary: z.string().max(2000).optional(),
    voiceServer: z.boolean().optional(),
    wakeWord: z.boolean().optional(),
    voiceLanguage: z.string().regex(/^(auto|[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2})$/).optional(),
    wakeName: z.string().trim().min(1).max(30).optional(),
    silenceSec: z.number().min(0.4).max(5).optional(),
    actWhileSpeaking: z.boolean().optional(),
    cursorSpeed: z.enum(['instant', 'fast', 'smooth']).optional(),
  }).strict(),
};
export type Settings = {
  model: 'default' | 'sonnet' | 'opus' | 'haiku' | 'fable'; speed: 'fastest' | 'balanced' | 'careful';
  speakReplies: boolean; autoListen: boolean; overlayColor: string; approvalTimeoutSec: number; askBeforeSensitive: boolean; vocabulary: string; voiceServer: boolean; wakeWord: boolean; wakeName: string; voiceLanguage: string; /** where the user last dragged the pill (top-left, screen points) */ pillPos?: { x: number; y: number }; silenceSec: number; onboarded: boolean; actWhileSpeaking: boolean; cursorSpeed: 'instant' | 'fast' | 'smooth';
};
export const DEFAULT_SETTINGS: Settings = { model: 'default', speed: 'fastest', speakReplies: false, autoListen: true, overlayColor: '#ffffff', approvalTimeoutSec: 30, askBeforeSensitive: false, vocabulary: '', voiceServer: false, wakeWord: true, wakeName: 'Vision', voiceLanguage: 'auto', silenceSec: 1.0, onboarded: false, actWhileSpeaking: true, cursorSpeed: 'fast' };
export const EFFORT = { fastest: 'low', balanced: 'medium', careful: 'high' } as const;

export type PermStatus = { screen: boolean; accessibility: boolean; microphone: string; speech: string; claude: string | null };

export interface DevxApi {
  submit(text: string): Promise<void>;
  endSession(): Promise<void>;
  togglePause(): Promise<void>;
  toggleMute(): Promise<boolean>;
  approve(id: string, approved: boolean): Promise<void>;
  getSettings(): Promise<Settings>; setSettings(s: Partial<Settings>): Promise<Settings>;
  getPermissions(): Promise<PermStatus>; requestPermission(kind: 'screen' | 'accessibility' | 'microphone' | 'speech'): Promise<PermStatus>;
  finishOnboarding(): Promise<void>;
  relaunch(): Promise<void>;
  pillDrag(phase: 'start' | 'end', grabX?: number, grabY?: number): void;
  openPane(pane: 'speech' | 'microphone'): Promise<void>;
  retryVoice(): Promise<void>;
  setInputMode(on: boolean): Promise<void>;
  onEvent(cb: (e: unknown) => void): () => void;
}
