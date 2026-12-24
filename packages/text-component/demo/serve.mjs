// Local preview of the component's production HTTP settings. Serve one
// consistent build and do the compression before the first request.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const root = new URL('../', import.meta.url);
const prefix = '/packages/text-component/';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};
const files = new Map();
function store(path, url = path) {
  const type = types[extname(path)];
  if (!type) return;
  const body = readFileSync(new URL(path, root));
  const br = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
  const hash = createHash('sha256').update(body).digest('hex');
  files.set(prefix + url, { body, br, type, etag: 'W/"' + hash + '"' });
}
function collect(directory) {
  for (const file of readdirSync(new URL(directory, root), { withFileTypes: true })) {
    const path = directory + file.name;
    if (file.isDirectory() && (['assets', 'core', 'demo', 'tests'].includes(path) || path.startsWith('assets/')))
      collect(path + '/');
    // Mount the demo beside main.js, just like the website.
    if (file.isFile()) store(path, directory === 'demo/' ? file.name : path);
  }
}
collect('');
// The tafsir preview and its source adapter are only in the repository.
const commentary = files.has(prefix + 'tafsir.html')
  ? (await import('./tafsir-source.mjs')).serveCommentary : null;
const { version } = JSON.parse(files.get(prefix + 'assets/runtime.json').body);

const server = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  if (pathname === '/') return res.writeHead(302, { Location: prefix }).end();
  if (pathname === '/favicon.ico') return res.writeHead(204).end();
  if (commentary && pathname.startsWith(prefix + 'tafsir/'))
    return commentary(pathname.slice((prefix + 'tafsir/').length).replace(/\.json$/, ''), res);
  const file = files.get(pathname.endsWith('/') ? pathname + 'index.html' : pathname);
  if (!file) return res.writeHead(404).end();

  const versioned = pathname.startsWith(prefix + 'assets/') && searchParams.get('v') === version;
  res.setHeader('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('ETag', file.etag);
  if (req.headers['if-none-match'] === file.etag) return res.writeHead(304).end();

  const brotli = req.headers['accept-encoding']?.split(',').some(value => value.trim() === 'br');
  if (brotli) res.setHeader('Content-Encoding', 'br');
  const data = brotli ? file.br : file.body;
  res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': data.length });
  res.end(data);
});
server.listen(Number(process.argv[2] ?? 8000), '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}${prefix}`);
});
