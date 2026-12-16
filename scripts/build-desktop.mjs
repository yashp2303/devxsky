import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
const common = { bundle: true, sourcemap: true, logLevel: 'info', tsconfig: 'tsconfig.json' };
mkdirSync('apps/desktop/dist/renderer', { recursive: true });
await build({ ...common, entryPoints: ['apps/desktop/src/main.ts'], outfile: 'apps/desktop/dist/main.cjs', platform: 'node', format: 'cjs', target: 'node20', external: ['electron'] });
await build({ ...common, entryPoints: ['apps/desktop/src/preload.ts'], outfile: 'apps/desktop/dist/preload.cjs', platform: 'node', format: 'cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['pill', 'pause', 'overlay', 'onboarding', 'settings', 'fixture'].map(n => `apps/desktop/src/renderer/${n}.ts`), outdir: 'apps/desktop/dist/renderer', platform: 'browser', format: 'iife', target: 'chrome130' });
for (const f of ['pill.html', 'pause.html', 'overlay.html', 'onboarding.html', 'settings.html', 'fixture.html', 'common.css']) cpSync(`apps/desktop/src/renderer/${f}`, `apps/desktop/dist/renderer/${f}`);
