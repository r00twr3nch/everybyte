import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { covers } from '../src/core/x509.js';
import { parseMessages } from '../src/core/tls.js';
import { verifySignature } from '../src/core/keys.js';
import { covered } from './helpers/covered.js';

test('a wildcard covers one level, and only that', () => {
  const names = ['example.com', '*.example.com'];
  for (const host of ['example.com', 'www.example.com', 'WWW.Example.com']) assert.ok(covers(names, host), host);
  for (const host of ['a.b.example.com', 'example.com.evil.test', 'evilexample.com', 'com', '.example.com']) assert.ok(!covers(names, host), host);
  assert.ok(!covers(['*'], 'example'), 'a bare star covers nothing');
});

test('reads every root certificate Node ships, down to the byte, and judges its signature like OpenSSL does', async () => {
  const u24 = (/** @type {number} */ n) => [n >> 16, (n >> 8) & 255, n & 255];
  let verified = 0;
  for (const pem of tls.rootCertificates) {
    const theirs = new X509Certificate(pem);
    const der = new Uint8Array(theirs.raw);
    const message = Uint8Array.from([11, ...u24(der.length + 9), 0, ...u24(der.length + 5), ...u24(der.length), ...der, 0, 0]);
    const { messages, fields } = parseMessages(message);
    covered(fields, 0, message.length, theirs.subject);
    const ours = messages[0].certificates[0];
    assert.equal(ours.validity.to.getTime(), new Date(theirs.validTo).getTime());
    if (ours.signatureAlgorithm === 'RSA with SHA-1') continue; // broken in 2017, a few old roots still carry one
    const good = await verifySignature(ours.signatureAlgorithm, ours, ours.signature, ours.tbs);
    assert.equal(good, theirs.verify(theirs.publicKey), theirs.subject);
    if (good) verified++;
  }
  assert.ok(verified > 90, `only ${verified} roots verified`);
});
