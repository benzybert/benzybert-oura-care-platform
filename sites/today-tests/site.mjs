/* A local copy of how Vercel serves sites/today: clean URLs for the pages, api/*.js as functions with
   req.query, req.body, res.status and res.json. For the tests, and for looking at the site on this machine:
     node sites/today-tests/site.mjs 4173 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../today/', import.meta.url)), require = createRequire(import.meta.url);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml' };

async function callFunction(name, url, req, res) {
  let handler;
  try { handler = require(join(root, 'api', `${name}.js`)); } catch (error) { if (error.code === 'MODULE_NOT_FOUND') { res.writeHead(404).end(); return; } throw error; }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  req.query = Object.fromEntries(url.searchParams);
  Object.defineProperty(req, 'body', { get() { return !text ? undefined : String(req.headers['content-type']).startsWith('application/json') ? JSON.parse(text) : text; } });
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (value) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); return res; };
  await handler(req, res);
}

export function startSite(port = 0) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      const api = /^\/api\/([a-z-]+)$/.exec(url.pathname);
      if (api) return await callFunction(api[1], url, req, res);
      if (url.pathname.startsWith('/api')) return res.writeHead(404).end();
      const path = normalize(url.pathname === '/' ? '/index.html' : extname(url.pathname) ? url.pathname : `${url.pathname}.html`);
      const body = await readFile(join(root, path));
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch (error) {
      if (!res.headersSent) res.writeHead(error.code === 'ENOENT' ? 404 : 500);
      res.end();
    }
  });
  return new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://localhost:${server.address().port}`, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) })); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await startSite(Number(process.argv[2]) || 4173)).url);
