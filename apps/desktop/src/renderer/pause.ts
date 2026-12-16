import type { DevxApi } from '../shared/ipc';
declare const devx: DevxApi;
document.getElementById('b')!.onclick = () => { void devx.togglePause(); };
devx.onEvent((e: any) => { if (e.t === 'state') document.body.classList.toggle('paused', e.state === 'PAUSED' || e.state === 'INTERRUPTED'); });
