import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const mapService = process.env.WORKSAFE_MAP_URL ?? 'http://127.0.0.1:8080';
const aiService = process.env.WORKSAFE_AI_URL ?? 'http://127.0.0.1:8000';
const host = process.env.WORKSAFE_HOST ?? '127.0.0.1';
const port = Number(process.env.WORKSAFE_PORT ?? 8765);

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2',
};

function proxy(req, res, service, path) {
  const url = new URL(service);
  url.pathname = path.pathname;
  url.search = path.search;
  const headers = {};
  for (const name of ['content-type', 'content-length', 'accept']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  const upstream = request(url, { method: req.method, headers, timeout: 90_000 }, reply => {
    res.writeHead(reply.statusCode, { 'Content-Type': reply.headers['content-type'] ?? 'application/octet-stream' });
    reply.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('Upstream timeout')));
  upstream.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '後端服務目前無法連線。' }));
  });
  res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && ['/api/analyze-company', '/analyze-company'].includes(url.pathname) &&
        req.headers['content-type']?.split(';')[0] === 'application/json') {
      url.pathname = '/analyze-company';
      return proxy(req, res, aiService, url);
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/stream' &&
        req.headers['content-type']?.split(';')[0] === 'application/json') {
      url.pathname = '/agent/stream';
      return proxy(req, res, aiService, url);
    }
    if (req.method === 'POST' && ['/api/agent', '/agent'].includes(url.pathname) &&
        req.headers['content-type']?.split(';')[0] === 'application/json') {
      url.pathname = '/agent';
      return proxy(req, res, aiService, url);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (url.pathname === '/map') {
      url.pathname = '/static/index.html';
      return proxy(req, res, mapService, url);
    }
    if (['/static/index.html', '/static/app.js', '/static/nearby.js', '/static/style.css', '/static/company-locations.json', '/api/penalties'].includes(url.pathname)
      || /^\/static\/img\/(girl|boy)_[12]\.png$/.test(url.pathname)) {
      return proxy(req, res, mapService, url);
    }

    const pathname = decodeURIComponent(url.pathname);
    const file = resolve(dist, '.' + (['/', '/search', '/company', '/character', '/agent'].includes(pathname) ? '/index.html' : pathname));
    if (!file.startsWith(dist + sep) || !(await stat(file)).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 400).end();
  }
});

if (!(await stat(resolve(dist, 'index.html')).catch(() => null))?.isFile()) {
  console.error('Run npx expo export --platform web first.');
  process.exit(1);
}
server.listen(port, host, () => console.log(`WorkSafe: http://${host}:${port}`));
