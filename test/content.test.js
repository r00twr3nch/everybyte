import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { called } from '../src/web/content/format.js';

const folder = new URL('../src/web/content/', import.meta.url);
const languages = await Promise.all(readdirSync(folder).filter((f) => f !== 'format.js').map(async (f) => (await import(new URL(f, folder).href)).default));
const en = languages.find((l) => l.code === 'en');
const keys = (o, prefix = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}/`) : [`${prefix}${k}`])).sort();

for (const { names, ...words } of languages) test(`${words.name} says everything, and leaves nothing empty`, () => {
  assert.deepEqual(keys(words), keys(en));
  for (const [k, v] of Object.entries(names ?? {})) assert.ok(v, `${words.code} ${k}`);
  for (const [k, v] of Object.entries(words.fields)) assert.ok(v.length > 3, `${words.code} ${k}`);
});

test('a language may rename what the parsers call things, and may leave it alone', () => {
  const tr = languages.find((l) => l.code === 'tr');
  assert.equal(called(en, 'Transaction ID'), 'Transaction ID');
  assert.equal(called(tr, 'Transaction ID'), 'İşlem numarası');
  assert.equal(called(tr, 'Certificate for example.com'), 'example.com sertifikası');
  assert.equal(called(tr, 'ClientHello'), 'ClientHello', 'names of protocol messages are names');
});
