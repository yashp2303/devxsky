import { defineConfig } from 'vitest/config';
import path from 'node:path';
const pk = (n: string) => path.resolve(__dirname, `packages/${n}/src/index.ts`);
export default defineConfig({
  resolve: { alias: Object.fromEntries(['shared','computer-control','safety','ai-providers','agent-orchestrator','overlay-engine','mcp-server','audio-engine'].map(n => [`@visionsky/${n}`, pk(n)])) },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20000 },
});
