import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuery, parseMessage, addresses, encodeName } from '../src/core/dns.js';
import { hex, unhex, leaves } from '../src/core/bytes.js';

test('a query is the bytes RFC 1035 says it is', () => {
  const q = buildQuery('example.com', { id: 0xabcd });
  assert.equal(hex(q), 'abcd01000001000000000001' + '076578616d706c6503636f6d00' + '00010001' + '00002904d000000000' + '0000');
});

test('a query parses back to the question that built it', () => {
  const m = parseMessage(buildQuery('news.ycombinator.com', { type: 'AAAA', id: 7 }));
  assert.equal(m.id, 7);
  assert.equal(m.response, false);
  assert.deepEqual(m.questions, [{ name: 'news.ycombinator.com', type: 'AAAA', class: 1 }]);
  assert.equal(m.additional[0].type, 'OPT');
});

test('answers follow compression pointers and CNAME chains', () => {
  const answer = unhex(
    'abcd 8180 0001 0002 0000 0000' +
    '03777777 076578616d706c65 03636f6d 00 0001 0001' +
    'c00c 0005 0001 0000003c 0002 c010' +
    'c010 0001 0001 0000012c 0004 5db8d822');
  const m = parseMessage(answer);
  assert.equal(m.response, true);
  assert.deepEqual(m.answers.map((a) => [a.name, a.type, a.data]), [['www.example.com', 'CNAME', 'example.com'], ['example.com', 'A', '93.184.216.34']]);
  assert.deepEqual(addresses(m), ['93.184.216.34']);
});

test('every byte belongs to exactly one field', () => {
  for (const bytes of [buildQuery('github.com'), unhex('abcd81800001000100000000 0161 00 00010001 c00c 0001 0001 0000012c 0004 01020304')]) {
    let at = 0;
    for (const f of leaves(parseMessage(bytes).fields)) { assert.equal(f.start, at, f.name); at = f.end; }
    assert.equal(at, bytes.length);
  }
});

test('IPv6 addresses are written the short way', () => {
  const aaaa = (ip) => addresses(parseMessage(unhex(`0001 8180 0000 0001 0000 0000 00 001c 0001 00000001 0010 ${ip}`)))[0];
  assert.equal(aaaa('26064700000000000000000068151a3b'), '2606:4700::6815:1a3b');
  assert.equal(aaaa('00000000000000000000000000000001'), '::1');
  assert.equal(aaaa('20010db8000000000001000000000000'), '2001:db8:0:0:1::');
  assert.equal(aaaa('00000000000000000000000000000000'), '::');
  assert.equal(aaaa('20010db8000100020003000400050006'), '2001:db8:1:2:3:4:5:6');
});

test('hostile input fails loudly instead of hanging', () => {
  assert.throws(() => parseMessage(unhex('0001 8180 0001 0000 0000 0000 c00c 0001 0001')), /loop/);
  assert.throws(() => parseMessage(unhex('0001 8180 0001')), RangeError);
  assert.throws(() => encodeName('a'.repeat(64)), /63/);
});
