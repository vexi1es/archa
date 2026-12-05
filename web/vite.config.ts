import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Dev talks to the FastAPI server (`archa serve`) through the proxy below.
// `npm run dev:mock` (mode "mock", see .env.mock) answers /api and /tiles from web/mock instead.
// A production build never contains mocks: building in mock mode is refused.
const webDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(async ({ command, mode }) => {
  // .env files are read from web/ even when Vite is started from the repository root.
  const env = loadEnv(mode, webDir, '');
  const useMock = env.VITE_USE_MOCK === '1';

  if (command === 'build' && useMock) {
    throw new Error('Refusing to build with VITE_USE_MOCK=1: mocks must never reach web/dist.');
  }

  const plugins: PluginOption[] = [react(), tailwindcss()];
  if (command === 'serve' && useMock) {
    const { mockApi } = await import('./mock/plugin.ts');
    plugins.push(mockApi());
  }

  const api = env.ARCHA_API ?? 'http://127.0.0.1:8010';

  return {
    root: webDir,
    envDir: webDir,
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
