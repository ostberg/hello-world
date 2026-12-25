// Minimal dependency-free static file server.
//   node scripts/serve.mjs [port]
// Locally it listens on localhost only. In a container (see Dockerfile) set
// HOST=0.0.0.0; the port comes from the PORT variable, as Cloud Run expects.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

// Only these are ever served; docs, scripts and repo metadata are not.
const PUBLIC = /^\/(index\.html|style\.css|(js|data|models|vendor|tools)\/[\w.\-\/]+)$/;

export function startServer(port = 8080, host = '127.0.0.1') {
  const server = http.createServer(async (req, res) => {
    try {
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      if (!PUBLIC.test(rel) || rel.includes('..')) throw new Error('not public');
      const file = path.join(ROOT, rel);
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) throw new Error('outside root');
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(port, host, () => resolve(server));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || Number(process.env.PORT) || 8080;
  const host = process.env.HOST || '127.0.0.1';
  await startServer(port, host);
  console.log(`Doppelgänger running at http://${host === '127.0.0.1' ? 'localhost' : host}:${port}/`);
  // Containers stop with SIGTERM; exit promptly instead of waiting to be killed.
  process.on('SIGTERM', () => process.exit(0));
}
