import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { gzipSync } from 'node:zlib';
import { capture } from '../src/node/capture.js';
import { resolve } from '../src/node/resolve.js';
import { encode, decode, keylog } from '../src/core/trace.js';
import { toPcapng } from '../src/core/pcapng.js';
import { buildTcp, checksum, parsePacket, FLAGS } from '../src/core/ip.js';
import { replay } from '../src/core/client.js';
import { verifySignature } from '../src/core/keys.js';
import { parseHead, readBody, inflate } from '../src/core/http.js';
import { concat, leaves, text, u16, utf8 } from '../src/core/bytes.js';
import { parseMessage, encodeName } from '../src/core/dns.js';
import { tell } from '../src/core/story.js';
import { chain, issue, keyPair } from './helpers/ca.js';
import { everyByte } from './helpers/covered.js';

const PAGE = '<!doctype html><title>hi</title><h1>Hello</h1>';
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(/** @type {any} */ (server.address()).port)));

/** A resolver that sends every name to this machine. */
async function resolver() {
  const socket = dgram.createSocket('udp4');
  socket.on('message', (q, from) => {
    const { questions } = parseMessage(new Uint8Array(q));
    const answer = concat(q.subarray(0, 2), u16(0x8180), u16(1), u16(1), u16(0), u16(0), encodeName(questions[0].name), u16(1), u16(1), [0xc0, 12], u16(1), u16(1), [0, 0, 1, 44], u16(4), [127, 0, 0, 1]);
    socket.send(answer, from.port, from.address);
  });
  await new Promise((r) => socket.bind(0, '127.0.0.1', () => r(undefined)));
  return { servers: [`127.0.0.1:${socket.address().port}`], close: () => socket.close() };
}

const page = (chunked) => (req, res) => {
  const body = gzipSync(PAGE);
  res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip', ...(chunked ? {} : { 'content-length': body.length }) });
  if (chunked) { res.write(body.subarray(0, 10)); res.end(body.subarray(10)); } else res.end(body);
};

async function readAnswer(trace) {
  const chunks = trace.tls ? (await replay(trace.tls.records, trace.tls)).filter((r) => r.type === 23).map((r) => ({ dir: r.dir, bytes: r.content })) : trace.plain.chunks;
  const data = concat(...chunks.filter((c) => c.dir === 'in').map((c) => c.bytes));
  const head = parseHead(data);
  const { body, framing } = readBody(head, data.subarray(head.size), true);
  return { head, framing, html: text((await inflate(body, head.get('content-encoding'))).bytes), request: text(chunks[0].bytes) };
}

for (const chunked of [false, true]) test(`captures a whole https page load (${chunked ? 'chunked' : 'with a length'}) and plays it back from JSON`, async () => {
  const pki = chain('ec', ['page.test']);
  const server = https.createServer({ cert: pki.pem, key: pki.key }, page(chunked));
  const [port, dns] = [await listen(server), await resolver()];
  try {
    const trace = await capture(`https://page.test:${port}/a?b=c`, { servers: dns.servers, extraRoots: [pki.root.der] });
    assert.deepEqual(trace.tls.trust.path, ['page.test', 'everybyte test intermediate', 'everybyte test root']);
    assert.equal(trace.tls.trust.ok, true);
    const again = decode(JSON.parse(JSON.stringify(encode(trace))));
    assert.deepEqual(again, trace);
    everyByte(await tell(again));
    const answer = await readAnswer(again);
    assert.equal(answer.html, PAGE);
    assert.equal(answer.framing, chunked ? 'chunked' : 'length');
    assert.match(answer.request, /^GET \/a\?b=c HTTP\/1\.1\r\nHost: page\.test:\d+\r\n/);
    assert.equal(parseMessage(again.dns.answer).answers[0].data, '127.0.0.1');
    const { dns: d, tcp, tls, http: h } = trace.marks;
    assert.ok(d[0] <= d[1] && d[1] <= tcp[0] && tcp[1] <= tls[0] && tls[1] <= h[0] && h[0] <= trace.marks.firstByte, 'time only moves forward');
  } finally { server.close(); dns.close(); }
});

test('refuses certificates nobody vouched for, expired ones, and other people’s', async () => {
  const cases = /** @type {[any, any, RegExp][]} */ ([
    [chain('ec', ['page.test']), {}, /nobody this machine trusts/],
    [chain('ec', ['page.test'], { to: new Date(Date.now() - 1000) }), 'root', /expired on/],
    [chain('ec', ['other.test']), 'root', /is for other\.test, not page\.test/],
  ]);
  const dns = await resolver();
  for (const [pki, trust, why] of cases) {
    const server = https.createServer({ cert: pki.pem, key: pki.key }, page(false));
    const port = await listen(server);
    const options = { servers: dns.servers, extraRoots: trust === 'root' ? [pki.root.der] : [] };
    await assert.rejects(capture(`https://page.test:${port}/`, options), (/** @type {any} */ e) => e.layer === 'tls' && why.test(e.message));
    const anyway = await capture(`https://page.test:${port}/`, { ...options, insecure: true });
    assert.equal(anyway.tls.trust.ok, false);
    assert.equal((await readAnswer(anyway)).html, PAGE);
    server.close();
  }
  dns.close();
});

test('walks to the root past a certificate that is only there for older machines', async () => {
  const pki = chain('ec', ['page.test']);
  const old = issue({ subject: { CN: 'an older root' }, keys: keyPair('ec'), ca: true });
  const cross = issue({ subject: pki.root.subject, keys: pki.root.keys, issuer: old, ca: true });
  const dns = await resolver();
  const server = https.createServer({ cert: pki.pem + cross.pem, key: pki.key }, page(false));
  const port = await listen(server);
  try {
    for (const [root, names] of /** @type {[any, string[]][]} */ ([
      [pki.root, ['page.test', 'everybyte test intermediate', 'everybyte test root']],
      [old, ['page.test', 'everybyte test intermediate', 'everybyte test root', 'an older root']],
    ])) {
      const trace = await capture(`https://page.test:${port}/`, { servers: dns.servers, extraRoots: [root.der] });
      const { path } = (await tell(trace)).steps.find((s) => s.id === 'certificate').data;
      assert.deepEqual(path.map((c) => c.subject.CN), names);
      for (const [i, c] of path.slice(0, -1).entries()) assert.ok(await verifySignature(c.signatureAlgorithm, path[i + 1], c.signature, c.tbs), `${c.subject.CN} is signed by the next one`);
    }
  } finally { server.close(); dns.close(); }
});

test('captures plain http, with nothing to decrypt', async () => {
  const server = http.createServer(page(false));
  const port = await listen(server);
  const trace = await capture(`http://127.0.0.1:${port}/`);
  server.close();
  assert.equal(trace.tls, null);
  assert.equal(trace.dns, null);
  assert.equal((await readAnswer(trace)).html, PAGE);
});

test('names the layer that failed', async () => {
  const server = http.createServer(); const port = await listen(server); server.close();
  await assert.rejects(capture(`http://127.0.0.1:${port}/`), (/** @type {any} */ e) => e.layer === 'tcp' && /nothing on it is listening/.test(e.message));
});

test('says so when a port speaks some other language', async () => {
  const server = net.createServer((s) => { s.on('error', () => {}); s.end('220 mail.test ready\r\n'); });
  const port = await listen(server);
  try {
    await assert.rejects(capture(`https://127.0.0.1:${port}/`), (/** @type {any} */ e) => e.layer === 'tls' && /does not speak TLS/.test(e.message));
    await assert.rejects(capture(`http://127.0.0.1:${port}/`), (/** @type {any} */ e) => e.layer === 'http' && /does not speak HTTP/.test(e.message));
  } finally { server.close(); }
});

test('asks again when a question gets lost on the way', async () => {
  let heard = 0;
  const socket = dgram.createSocket('udp4');
  socket.on('message', (q, from) => { if (heard++) socket.send(Buffer.concat([q.subarray(0, 2), Buffer.from([0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0, 4, 112, 97, 103, 101, 4, 116, 101, 115, 116, 0, 0, 1, 0, 1, 0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 192, 0, 2, 7])]), from.port, from.address); });
  await new Promise((r) => socket.bind(0, '127.0.0.1', () => r(null)));
  try {
    const found = await resolve('page.test', { servers: [`127.0.0.1:${socket.address().port}`], timeout: 60 });
    assert.equal(found.address, '192.0.2.7');
    assert.equal(heard, 2);
  } finally { socket.close(); }
});

test('rebuilt TCP headers have checksums that add up', () => {
  for (const [a, b] of [['10.0.0.1', '93.184.216.34'], ['2001:db8::1', '2606:4700::6810:84e5']]) {
    const bytes = buildTcp({ from: { address: a, port: 51000 }, to: { address: b, port: 443 }, seq: 1, flags: FLAGS.SYN, payload: utf8('x') });
    const p = parsePacket(bytes);
    assert.deepEqual([p.source, p.destination, p.sport, p.dport, p.flags], [a, b, 51000, 443, ['SYN']]);
    let at = 0; for (const f of leaves(p.fields)) { assert.equal(f.start, at, f.name); at = f.end; }
    assert.equal(at, bytes.length);
    if (p.version === 4) assert.equal(checksum(bytes.subarray(0, 20)), 0);
    const tcp = bytes.subarray(p.version === 4 ? 20 : 40);
    const addresses = p.version === 4 ? bytes.subarray(12, 20) : bytes.subarray(8, 40);
    assert.equal(checksum(concat(addresses, [0, 6], u16(tcp.length), tcp)), 0);
  }
});

test('exports a pcapng whose blocks line up and that carries its own keys', async () => {
  const pki = chain('ec', ['page.test']);
  const server = https.createServer({ cert: pki.pem, key: pki.key }, page(false));
  const [port, dns] = [await listen(server), await resolver()];
  const trace = await capture(`https://page.test:${port}/`, { servers: dns.servers, insecure: true });
  server.close(); dns.close();
  const file = toPcapng(trace);
  const view = new DataView(file.buffer);
  const types = [];
  for (let at = 0; at < file.length;) {
    const size = view.getUint32(at + 4, true);
    assert.equal(size % 4, 0);
    assert.equal(view.getUint32(at + size - 4, true), size);
    types.push(view.getUint32(at, true));
    at += size;
  }
  assert.deepEqual(types.slice(0, 3), [0x0a0d0d0a, 1, 10]);
  assert.ok(types.length > 10);
  assert.ok(text(file).includes(keylog(trace)));
});
