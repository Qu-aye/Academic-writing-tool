import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const clientDir = fileURLToPath(new URL('.', import.meta.url));
const workspaceRootDir = path.resolve(clientDir, '..', '..');

// The documented setup keeps a single .env in the workspace root, but Vite only
// reads apps/client/.env* by default. Read both: root files supply the defaults
// and apps/client files still win, exactly as they did before.
//
// Vite exposes `define` entries under `import.meta.env.` in both the dev server
// and the build, so one list covers both. Keys that already come from
// apps/client files, the shell, or Vite's own defaults are left to Vite.
function workspaceEnvDefine(mode: string): Record<string, string> {
  const rootEnv = loadEnv(mode, workspaceRootDir, '');
  const clientEnv = loadEnv(mode, clientDir, '');
  const define: Record<string, string> = {};

  for (const [key, value] of Object.entries(rootEnv)) {
    if (!key.startsWith('VITE_') || key in clientEnv) continue;
    define[`import.meta.env.${key}`] = JSON.stringify(value);
  }

  return define;
}

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: workspaceEnvDefine(mode),
  server: {
    port: 5173,
  },
}));
