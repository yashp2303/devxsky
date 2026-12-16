import { contextBridge, ipcRenderer } from 'electron';
import type { DevxApi } from './shared/ipc';
const api: DevxApi = {
  submit: text => ipcRenderer.invoke('devx:submit', { text }),
  endSession: () => ipcRenderer.invoke('devx:session:end'),
  togglePause: () => ipcRenderer.invoke('devx:pause'),
  toggleMute: () => ipcRenderer.invoke('devx:mute'),
  approve: (id, approved) => ipcRenderer.invoke('devx:approve', { id, approved }),
  getSettings: () => ipcRenderer.invoke('devx:settings:get'),
  setSettings: s => ipcRenderer.invoke('devx:settings:set', s),
  getPermissions: () => ipcRenderer.invoke('devx:perm:get'),
  requestPermission: kind => ipcRenderer.invoke('devx:perm:request', { kind }),
  finishOnboarding: () => ipcRenderer.invoke('devx:onboarding:done'),
  relaunch: () => ipcRenderer.invoke('devx:relaunch'),
  pillDrag: (phase, grabX, grabY) => ipcRenderer.send('devx:pill:drag', phase === 'start' ? 'start' : 'end', Number(grabX) || 0, Number(grabY) || 0),
  openPane: pane => ipcRenderer.invoke('devx:voice:open-pane', { pane }),
  retryVoice: () => ipcRenderer.invoke('devx:voice:retry'),
  setInputMode: on => ipcRenderer.invoke('devx:input-mode', on === true),
  onEvent: cb => { const h = (_: unknown, e: unknown) => cb(e); ipcRenderer.on('devx:event', h); return () => ipcRenderer.removeListener('devx:event', h); },
};
contextBridge.exposeInMainWorld('devx', api);
