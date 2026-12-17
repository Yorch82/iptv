import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

function collectFiles(dir: string, base = ''): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...collectFiles(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

/**
 * Genera `dist/sw.js` al terminar la build con la lista exacta de recursos de la app
 * y una versión derivada de su contenido, para precachear el shell sin dependencias extra.
 */
function butacaServiceWorkerPlugin(): Plugin {
  return {
    name: 'butaca-service-worker',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const templatePath = path.resolve(process.cwd(), 'src/pwa/sw.template.js');
      if (!fs.existsSync(distDir) || !fs.existsSync(templatePath)) return;

      const files = collectFiles(distDir)
        .filter((file) => file !== 'sw.js' && !file.endsWith('.map'))
        .sort();
      const urls = files.map((file) => `/${file}`);
      const hash = createHash('sha256');
      for (const file of files) {
        hash.update(file);
        hash.update(fs.readFileSync(path.join(distDir, file)));
      }
      const template = fs.readFileSync(templatePath, 'utf8');
      hash.update(template);
      const version = hash.digest('hex').slice(0, 12);
      const sw = template
        .replace('__BUTACA_VERSION__', version)
        .replace('__BUTACA_PRECACHE__', JSON.stringify(urls, null, 2));
      fs.writeFileSync(path.join(distDir, 'sw.js'), sw, 'utf8');
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const proxyPort = env.PORT || '8787';

  return {
    plugins: [react(), butacaServiceWorkerPlugin()],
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
