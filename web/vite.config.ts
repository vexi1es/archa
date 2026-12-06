import { execSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Dev talks to the FastAPI server (`archa serve`) through the proxy below.
// `npm run dev:mock` (mode "mock", see .env.mock) answers /api and /tiles from web/mock instead.
// A production build never contains mocks: building in mock mode is refused.
const webDir = fileURLToPath(new URL('.', import.meta.url));

/** dist/build.json: the commit and time of this build, which the server reports (not git HEAD at request time). */
function buildStamp(): PluginOption {
  return {
    name: 'archa-build-stamp',
    apply: 'build',
    generateBundle() {
      let commit = 'unknown';
      try {
        commit = execSync('git rev-parse --short HEAD', { cwd: webDir, encoding: 'utf8' }).trim();
      } catch {
        // not a git checkout: the stamp still has the time
      }
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ commit, built_at: new Date().toISOString() }) });
    },
  };
}

export default defineConfig(async ({ command, mode }) => {
  // .env files are read from web/ even when Vite is started from the repository root.
  const env = loadEnv(mode, webDir, '');
  const useMock = env.VITE_USE_MOCK === '1';

  if (command === 'build' && useMock) {
    throw new Error('Refusing to build with VITE_USE_MOCK=1: mocks must never reach web/dist.');
  }

  const plugins: PluginOption[] = [react(), tailwindcss(), buildStamp()];
  if (command === 'serve' && useMock) {
    const { mockApi } = await import('./mock/plugin.ts');
    plugins.push(mockApi());
  }

  const api = env.ARCHA_API ?? 'http://127.0.0.1:8010';

  return {
    root: webDir,
    envDir: webDir,
    // the mode is part of the pre-bundle hash: a cache per mode lets `dev` and `dev:mock` run side by side
    cacheDir: useMock ? 'node_modules/.vite-mock' : 'node_modules/.vite',
    plugins,
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: useMock
        ? undefined
        : {
            '/api': { target: api, changeOrigin: true },
            '/tiles': { target: api, changeOrigin: true },
            '/terrain': { target: api, changeOrigin: true },
          },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      chunkSizeWarningLimit: 2500,
    },
  };
});
