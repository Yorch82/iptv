import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const proxyPort = env.PORT || '8787';

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/proxy': {
          target: `http://127.0.0.1:${proxyPort}`,
          changeOrigin: false,
        },
      },
    },
    worker: {
      format: 'es',
    },
    build: {
      target: 'es2022',
    },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts'],
      testTimeout: 15000,
      hookTimeout: 20000,
      restoreMocks: true,
    },
  };
});
