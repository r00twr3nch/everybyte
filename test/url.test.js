import test from 'node:test';
import assert from 'node:assert/strict';
import { dissect, normalize } from '../src/core/url.js';

const typed = (input) => dissect(input).parts.filter((p) => !p.implied).map((p) => p.text).join('');
const filled = (input) => dissect(input).parts.filter((p) => p.implied).map((p) => p.implied);

test('knows what was typed and what the browser filled in', () => {
  assert.equal(typed('example.com'), 'example.com');
  assert.deepEqual(filled('example.com'), ['https', '://', ':443', '/']);
  assert.deepEqual(filled('http://info.cern.ch'), [':80', '/']);
  assert.deepEqual(filled('https://example.com:8443/a?b=c'), []);
  assert.equal(typed('example.com/a?b=c#d'), 'example.com/a?b=c#d');
  assert.equal(dissect('example.com/a?b=c#d').path, '/a?b=c', 'the fragment never leaves the browser');
});

test('tells an address from a search', () => {
  for (const good of ['example.com', 'localhost:3000', 'HTTP://Example.COM/x', '1.1.1.1', 'http://[::1]:8080', 'bücher.example']) assert.ok(normalize(good), good);
  assert.equal(normalize('bücher.example').hostname, 'xn--bcher-kva.example');
  for (const bad of ['', 'what is dns', 'dns', 'ftp://example.com', 'http://']) assert.throws(() => normalize(bad), TypeError, bad);
});
