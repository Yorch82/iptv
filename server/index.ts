import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProxyHandler } from './proxy';
import { formatAccessLog, isLoopbackHost } from './security';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, '..');
const distDir = path.join(rootDir, 'dist');
const indexFile = path.join(distDir, 'index.html');

// Carga opcional de .env (las variables ya definidas en el entorno tienen prioridad).
try {
  process.loadEnvFile(path.join(rootDir, '.env'));
} catch {
  // Sin archivo .env: se usan los valores por defecto.
}

const port = Number(process.env.PORT ?? 8787) || 8787;
const host = (process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
const token = process.env.PROXY_TOKEN?.trim() || undefined;
const upstreamTimeoutMs = Number(process.env.PROXY_TIMEOUT_MS ?? 20_000) || 20_000;

const app = express();
app.disable('x-powered-by');

// Log de acceso mínimo: solo método, ruta sin query, estado y duración.
// Nunca se registran URLs de destino, tokens ni credenciales.
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    if (req.path === '/proxy') {
      console.log(formatAccessLog(req.method, req.path, res.statusCode, Date.now() - startedAt));
    }
  });
  next();
});

// TEMP DIAG: recepción de diagnóstico del navegador (eliminar tras investigar).
app.post('/__diag', (req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    try {
      const ua = String(req.headers['user-agent'] ?? '');
      const target = /firefox/i.test(ua) ? 'live-diag-firefox.json' : 'live-diag-other.json';
      fs.mkdirSync(path.join(rootDir, 'scripts', 'out'), { recursive: true });
      fs.writeFileSync(path.join(rootDir, 'scripts', 'out', target), Buffer.concat(chunks));
    } catch {
      // ignorar
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end('ok');
  });
});

app.get('/proxy/health', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, service: 'butaca-proxy', tokenRequired: Boolean(token) });
});

const proxyHandler = createProxyHandler({ token, upstreamTimeoutMs });
app.options('/proxy', proxyHandler);
app.all('/proxy', proxyHandler);

const hasFrontendBuild = fs.existsSync(indexFile);
if (hasFrontendBuild) {
  app.use(
    express.static(distDir, {
      index: false,
      setHeaders: (res, filePath) => {
        const base = path.basename(filePath);
        if (base === 'index.html' || base === 'sw.js' || base === 'manifest.webmanifest') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  // Fallback SPA para rutas del cliente (nunca para /proxy).
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/proxy') || !req.accepts('html')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .type('text/plain; charset=utf-8')
      .send(
        'Butaca: el frontend todavía no está compilado. Usa «npm run dev» y abre http://localhost:5173, o ejecuta «npm run build» y vuelve a lanzar «npm start».',
      );
  });
}

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

// Manejador de errores sin detalles internos.
app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[butaca/proxy] error interno');
  if (!res.headersSent) res.status(500).json({ error: 'internal_error' });
  else if (!res.writableEnded) res.end();
});

const server = app.listen(port, host, () => {
  const shownHost = isLoopbackHost(host) ? host : 'localhost';
  console.log(`Butaca · proxy local en http://${shownHost}:${port}`);
  if (!isLoopbackHost(host) && !token) {
    console.warn(
      'Aviso: el proxy escucha fuera de localhost sin PROXY_TOKEN. Define PROXY_TOKEN para proteger el acceso.',
    );
  }
  if (hasFrontendBuild) {
    console.log(`Abre la app en http://${shownHost}:${port}`);
  } else {
    console.log('Frontend sin compilar: en desarrollo abre http://localhost:5173 (npm run dev) o ejecuta npm run build.');
  }
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`El puerto ${port} ya está en uso. Cierra el proceso que lo ocupa o define otra variable PORT.`);
  } else {
    console.error('No se pudo iniciar el servidor local.');
  }
  process.exitCode = 1;
});

function shutdown(): void {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
