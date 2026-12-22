// Groscan — kleine Node-server zonder afhankelijkheden (Node 20+).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './app.mjs';
import { handleData } from './store.mjs';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };
const env = { APP_KEY: process.env.APP_KEY || '' };

const server = http.createServer(async (req, res) => {
  try {
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const url = new URL(req.url, proto + '://' + (req.headers.host || 'localhost'));
    if (url.pathname.startsWith('/api/')) {
      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > 600 * 1024) { res.writeHead(413).end(); return; } chunks.push(c); }
        body = Buffer.concat(chunks);
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const request = new Request(url, { method: req.method, headers, body });
      if (env.APP_KEY && url.pathname === '/api/data' && headers.get('x-app-key') !== env.APP_KEY) { res.writeHead(403).end(); return; }
      const r = url.pathname === '/api/data' ? await handleData(request) : await handleApi(request, env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    p = normalize(p).replace(/^(\.\.[/\\])+/, '');
    const file = join(PUBLIC, p);
    if (!file.startsWith(PUBLIC)) { res.writeHead(404).end(); return; }
    const data = await readFile(file).catch(() => null);
    if (!data) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Niet gevonden'); return; }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    res.end(data);
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end('Serverfout');
  }
});
server.listen(PORT, HOST, () => console.log(`Groscan draait op http://${HOST}:${PORT}`));
