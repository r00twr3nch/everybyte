import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { serve } from '../src/node/serve.js';

test('the local server gives away the player and nothing else', async () => {
  const { server, url } = await serve({ trace: { secret: 1 } });
  const port = Number(new URL(url).port);
  const ask = (path, host = `localhost:${port}`) => new Promise((ok, no) => { http.get({ port, host: '127.0.0.1', path, headers: { host } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no); });
  try {
    for (const path of ['/', '/src/web/app.js', '/src/core/tls.js', '/traces/local.json']) assert.equal(await ask(path), 200, path);
    for (const path of ['/package.json', '/.git/config', '/src/../package.json', '/src/%2e%2e/package.json', '/src/..%2fpackage.json', '/test/helpers/ca.js', '/src']) assert.equal(await ask(path), 404, path);
    assert.equal(await ask('/%zz'), 400);
    assert.equal(await ask('/traces/local.json', 'evil.example'), 403, 'a rebound name');
  } finally { server.close(); }
});
