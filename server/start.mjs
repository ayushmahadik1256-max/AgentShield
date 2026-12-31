// Standalone production server: serves built client from dist/ and full /api/* routes.
// Usage: npm run build && npm start  (PORT env defaults to 4173)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, extname, join } from 'node:path';
import { handleApiRequest } from './router.ts';

const rootDir = process.cwd();
const distDir = resolve(rootDir, 'dist');
const port = Number(process.env.PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const server = http.createServer(async (req, res) => {
  try {
    const handled = await handleApiRequest(req, res, { rootDir });
    if (handled) return;

    const url = new URL(req.url || '/', 'http://localhost');
    const safePath = decodeURIComponent(url.pathname).replace(/\.\./g, '');
    let filePath = join(distDir, safePath);
    if (!filePath.startsWith(distDir)) filePath = join(distDir, 'index.html');
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      filePath = join(distDir, 'index.html');
    }
    if (!existsSync(filePath)) {
      res.statusCode = 404;
      res.end('Run npm run build first to produce dist/');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[extname(filePath)] || 'application/octet-stream');
    res.end(readFileSync(filePath));
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: String(err?.message || err).slice(0, 200) }));
    }
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`AgentShield server listening on http://localhost:${port} (dist + /api)`);
});
