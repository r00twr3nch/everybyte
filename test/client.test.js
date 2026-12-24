import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import net from 'node:net';
import { X509Certificate } from 'node:crypto';
import { connect, replay } from '../src/core/client.js';
import { parseMessages, parseRecord } from '../src/core/tls.js';
import { parseCertificate, covers } from '../src/core/x509.js';
import { RecordCipher, SUITES, verifySignature } from '../src/core/keys.js';
import { concat, leaves, text, utf8, hex } from '../src/core/bytes.js';
import { recordStream } from '../src/node/socket.js';
import { chain } from './helpers/ca.js';

/**
 * Talk to Node's own TLS server, which is OpenSSL: if we got anything wrong, it hangs up.
 * @param {{ type?: string, ciphers?: string, curve?: string, max?: tls.SecureVersion, min?: tls.SecureVersion, repack?: number }} [options]
 */
async function session({ type = 'ec', ciphers, curve, max = 'TLSv1.3', min = 'TLSv1.2', repack } = {}) {
  const pki = chain(type, ['localhost']);
  const keylog = [];
  const server = tls.createServer({ cert: pki.pem, key: pki.key, ciphers, ecdhCurve: curve ?? 'auto', maxVersion: max, minVersion: min, ALPNProtocols: ['http/1.1'] }, (s) => {
    s.on('error', () => {});
    s.once('data', (d) => s.end(`you said ${d}`));
  });
  server.on('keylog', (l) => keylog.push(l.toString().trim()));
  server.on('tlsClientError', () => {});
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  const socket = net.connect(/** @type {any} */ (server.address()).port, '127.0.0.1');
  await new Promise((r) => socket.once('connect', r));
  const stream = recordStream(socket);
  if (repack) stream.receive = repacked(stream.receive, keylog, repack);
  try {
    const c = await connect({ host: 'localhost', ...stream });
    await c.write(utf8('hello'));
    let answer = '';
    for (let part; (part = await c.read());) answer += text(part);
    return { ...c, answer, keylog, pki };
  } finally { socket.destroy(); server.close(); }
}

/**
 * OpenSSL gives every handshake message a record of its own. Google and
 * Cloudflare put several in one, and a long chain can be cut anywhere. This
 * stands in between with the server's own keys and packs them again.
 */
function repacked(receive, keylog, size) {
  const queue = [];
  let done = false;
  return async () => {
    if (queue.length) return queue.shift();
    const bytes = await receive();
    if (done || bytes[0] !== 23) return bytes;
    done = true;
    const secret = Uint8Array.from(Buffer.from(keylog.find((l) => l.startsWith('SERVER_HANDSHAKE_TRAFFIC_SECRET')).split(' ')[2], 'hex'));
    const [open, seal] = [await RecordCipher.create(SUITES[0x1301], secret), await RecordCipher.create(SUITES[0x1301], secret)];
    let flight = (await open.open(bytes)).content;
    while (parseMessages(flight).messages.at(-1).type !== 20) flight = concat(flight, (await open.open(await receive())).content);
    for (let at = 0; at < flight.length; at += size) queue.push(await seal.seal(22, flight.slice(at, at + size)));
    return queue.shift();
  };
}

for (const [label, options, suite, group] of /** @type {[string, any, string, string][]} */ ([
  ['AES-128, X25519, ECDSA', { ciphers: 'TLS_AES_128_GCM_SHA256' }, 'TLS_AES_128_GCM_SHA256', 'X25519'],
  ['AES-256, X25519, RSA', { type: 'rsa', ciphers: 'TLS_AES_256_GCM_SHA384' }, 'TLS_AES_256_GCM_SHA384', 'X25519'],
  ['AES-128, P-256, P-384 certificate', { type: 'p384', ciphers: 'TLS_AES_128_GCM_SHA256', curve: 'P-256' }, 'TLS_AES_128_GCM_SHA256', 'P-256'],
])) {
  test(`shakes hands with OpenSSL: ${label}`, async () => {
    const s = await session(options);
    assert.equal(s.answer, 'you said hello');
    assert.equal(s.suite.name, suite);
    assert.equal(s.group, group);
    assert.equal(s.alpn, 'http/1.1');
    const line = (name) => s.keylog.find((l) => l.startsWith(name)).split(' ')[2];
    assert.equal(hex(s.secrets.clientHandshake), line('CLIENT_HANDSHAKE_TRAFFIC_SECRET'), 'both sides derived the same secret');
    assert.equal(hex(s.secrets.serverApplication), line('SERVER_TRAFFIC_SECRET_0'));
  });
}

test('a recorded session decrypts again from its records and secrets', async () => {
  const s = await session();
  const played = await replay(s.records, { suite: s.suite.id, secrets: s.secrets });
  const names = played.flatMap((r) => (r.messages ?? []).map((m) => `${r.dir} ${m.name}`));
  assert.deepEqual(names.slice(0, 5), ['in EncryptedExtensions', 'in Certificate', 'in CertificateVerify', 'in Finished', 'out Finished']);
  assert.ok(names.slice(5).every((n) => n === 'in NewSessionTicket'), 'OpenSSL may hand out tickets afterwards, nothing else');
  assert.deepEqual(played.filter((r) => r.type === 23).map((r) => [r.dir, text(r.content)]), [['out', 'hello'], ['in', 'you said hello']]);
  const tampered = s.records.map((r) => ({ ...r, bytes: r.bytes.slice() }));
  tampered.at(-1).bytes[20] ^= 1;
  await assert.rejects(replay(tampered, { suite: s.suite.id, secrets: s.secrets }), /does not match/);
});

for (const [label, repack] of /** @type {[string, number][]} */ ([['all in one record', 16000], ['cut into pieces of 100 bytes', 100]])) {
  test(`reads a handshake that arrives ${label}`, async () => {
    const s = await session({ type: 'rsa', ciphers: 'TLS_AES_128_GCM_SHA256', repack });
    assert.equal(s.answer, 'you said hello');
    const played = await replay(s.records, { suite: s.suite.id, secrets: s.secrets });
    const flight = played.filter((r) => r.dir === 'in' && r.epoch === 'handshake');
    const size = flight.reduce((n, r) => n + r.content.length, 0);
    assert.equal(flight.length, Math.ceil(size / repack));
    assert.deepEqual(flight.flatMap((r) => r.messages.map((m) => m.name)), ['EncryptedExtensions', 'Certificate', 'CertificateVerify', 'Finished']);
  });
}

test('every byte of every record is accounted for', async () => {
  const s = await session({ type: 'rsa' });
  const played = await replay(s.records, { suite: s.suite.id, secrets: s.secrets });
  const covered = (fields, length, what) => {
    let at = 0;
    for (const f of leaves(fields)) { assert.equal(f.start, at, `${what}: gap before ${f.name}`); at = f.end; }
    assert.equal(at, length, what);
  };
  for (const r of s.records) covered(parseRecord(r.bytes).fields, r.bytes.length, `record ${r.bytes[0]}`);
  for (const r of played) for (const m of r.messages ?? []) covered(parseMessages(m.bytes).fields, m.bytes.length, m.name);
});

test('says why when a server is stuck on TLS 1.2', async () => {
  await assert.rejects(session({ max: 'TLSv1.2' }), /TLS 1\.2 or older|refused TLS 1\.3/);
});

test('certificates read the same as they do in Node', async () => {
  for (const type of ['ec', 'rsa', 'p384']) {
    const { root, middle, end } = chain(type, ['example.com', '*.example.com']);
    const ours = parseCertificate(end.der);
    const theirs = new X509Certificate(end.pem);
    assert.equal(ours.subject.CN, 'example.com');
    assert.equal(ours.issuer.CN, 'everybyte test intermediate');
    assert.equal(ours.serial.toUpperCase(), theirs.serialNumber);
    assert.equal(ours.validity.to.getTime(), new Date(theirs.validTo).getTime());
    assert.deepEqual(ours.names, ['example.com', '*.example.com']);
    assert.equal(ours.key.bits, { ec: 256, rsa: 2048, p384: 384 }[type]);
    const parent = parseCertificate(middle.der);
    assert.equal(await verifySignature(ours.signatureAlgorithm, parent, ours.signature, ours.tbs), true);
    assert.equal(await verifySignature(parent.signatureAlgorithm, parseCertificate(root.der), parent.signature, parent.tbs), true);
    assert.equal(await verifySignature(ours.signatureAlgorithm, parseCertificate(root.der), ours.signature, ours.tbs), false);
  }
});

test('wildcards cover one label and no more', () => {
  assert.equal(covers(['*.example.com'], 'www.example.com'), true);
  assert.equal(covers(['*.example.com'], 'example.com'), false);
  assert.equal(covers(['*.example.com'], 'a.b.example.com'), false);
  assert.equal(covers(['Example.com'], 'example.COM'), true);
});
