import test from 'node:test';
import assert from 'node:assert/strict';
import { covers } from '../src/core/x509.js';

test('a wildcard covers one level, and only that', () => {
  const names = ['example.com', '*.example.com'];
  for (const host of ['example.com', 'www.example.com', 'WWW.Example.com']) assert.ok(covers(names, host), host);
  for (const host of ['a.b.example.com', 'example.com.evil.test', 'evilexample.com', 'com', '.example.com']) assert.ok(!covers(names, host), host);
  assert.ok(!covers(['*'], 'example'), 'a bare star covers nothing');
});
