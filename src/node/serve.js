import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

/**
 * Serve the player from this package, plus one trace from memory. Listens on
 * localhost only: a trace holds the keys to a connection you just made.
 * @param {{ trace?: object, port?: number }} [options]
 */
export function serve({ trace, port = 0 } = {}) {
  const server = createServer((req, res) => {
    const refuse = (status, why) => { res.writeHead(status, { 'content-type': 'text/plain' }); res.end(why); };
    // A page elsewhere could point its own name at 127.0.0.1 and ask for the trace. It cannot fake this header.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return refuse(403, 'Only for this machine');
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { return refuse(400, 'That is not an address'); }
    if (path === '/traces/local.json' && trace) { res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }); return res.end(JSON.stringify(trace)); }
    const file = normalize(join(ROOT, path === '/' ? 'index.html' : path));
    const allowed = file === join(ROOT, 'index.html') || ['src', 'traces', 'docs'].some((d) => file.startsWith(join(ROOT, d) + sep));
    let found = false;
    try { found = allowed && statSync(file).isFile(); } catch { /* not there */ }
    if (!found) return refuse(404, 'Not here');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://localhost:${/** @type {any} */ (server.address()).port}/` }));
  });
}
