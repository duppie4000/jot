// Local preview: npm start
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const root = new URL('..', import.meta.url).pathname;
createServer(async (q, r) => {
  let p = normalize(new URL(q.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  try { const b = await readFile(join(root, p)); r.writeHead(200, { 'content-type': types[extname(p)] || 'text/plain' }); r.end(b); }
  catch { r.writeHead(404); r.end(); }
}).listen(process.env.PORT || 8123, '127.0.0.1');
